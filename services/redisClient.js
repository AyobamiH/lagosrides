// Lightweight Redis client wrapper for geospatial + hash operations
// Uses the official redis v4 client
require('../env');
const { createClient } = require('redis');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const REDIS_OPTIONAL = process.env.REDIS_OPTIONAL === 'true'; // legacy flag
const DISABLE_REDIS = process.env.DISABLE_REDIS === 'true';    // legacy disable
// New consolidated mode env: REDIS_MODE=disabled|optional|required
const REDIS_MODE = (process.env.REDIS_MODE || (DISABLE_REDIS ? 'disabled' : (REDIS_OPTIONAL ? 'optional' : 'required'))).toLowerCase();

// In-memory fallback structures
const memoryGeo = new Map(); // key -> Map(member -> {longitude, latitude})
const memoryHash = new Map(); // key -> plain object

let client = null;
let isReady = false;
let permanentlyFailed = false;
let connectionAttempts = 0;
let firstErrorLogged = false;
// Dedicated Pub/Sub connection state
let subClient = null;
let subReady = false;

function logOnce(...args) {
  if (!firstErrorLogged) {
    console.error(...args);
    firstErrorLogged = true;
  }
}

async function connectWithRetry() {
  if (REDIS_MODE === 'disabled') {
    permanentlyFailed = true;
    return;
  }
  if (permanentlyFailed || isReady) return;
  if (!client) {
    client = createClient({ url: REDIS_URL });
    client.on('error', (err) => {
      if (REDIS_MODE === 'required') {
        logOnce('Redis Client Error (showing first occurrence):', err.code || err.message);
      } // suppress error noise in optional mode
    });
  }
  try {
    connectionAttempts++;
    await client.connect();
    isReady = true;
    if (connectionAttempts > 1) {
      console.warn('Redis reconnected after attempts:', connectionAttempts);
    }
  } catch (err) {
    if (REDIS_MODE === 'optional') {
      permanentlyFailed = true; // single silent fail
    } else if (REDIS_MODE === 'required') {
      const maxAttempts = parseInt(process.env.REDIS_CONNECT_MAX_ATTEMPTS || '0', 10); // 0 = unlimited
      const backoff = Math.min(30000, 1000 * Math.pow(2, connectionAttempts));
      if (maxAttempts && connectionAttempts >= maxAttempts) {
        permanentlyFailed = true;
        console.error('Redis required but max attempts reached. Falling back to memory. Last error:', err.code || err.message);
      } else {
        console.warn(`Redis connect failed (attempt ${connectionAttempts}). Retrying in ${backoff}ms`);
        setTimeout(connectWithRetry, backoff).unref();
      }
    } else {
      permanentlyFailed = true; // disabled safety
    }
  }
}

connectWithRetry();

async function ensureSubscriber() {
  if (REDIS_MODE === 'disabled' || permanentlyFailed) return;
  if (subReady) return;
  try {
    if (!subClient) {
      // Create a separate connection for Pub/Sub
      subClient = createClient({ url: REDIS_URL });
      subClient.on('error', (err) => {
        if (REDIS_MODE === 'required') logOnce('Redis Sub Error (first):', err.code || err.message);
      });
    }
    if (!subReady) {
      await subClient.connect();
      subReady = true;
    }
  } catch (e) {
    // Do not throw; leave subReady false and allow caller to proceed without subscription
    if (REDIS_MODE === 'required') {
      console.warn('Redis subscriber connect failed:', e.code || e.message);
    }
  }
}

/* ================= In-memory fallback implementations ================= */
function memGeoAdd(key, { longitude, latitude, member }) {
  if (!memoryGeo.has(key)) memoryGeo.set(key, new Map());
  memoryGeo.get(key).set(member, { longitude: Number(longitude), latitude: Number(latitude) });
  return 1;
}

function haversine(lon1, lat1, lon2, lat2) {
  const R = 6371000; // m
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon/2)**2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

function memGeoRadius(key, longitude, latitude, radiusMeters) {
  const bucket = memoryGeo.get(key);
  if (!bucket) return [];
  const results = [];
  for (const [member, loc] of bucket.entries()) {
    const dist = haversine(longitude, latitude, loc.longitude, loc.latitude);
    if (dist <= radiusMeters) results.push(member);
  }
  return results;
}

function memHSet(key, obj) {
  const existing = memoryHash.get(key) || {};
  Object.assign(existing, obj);
  memoryHash.set(key, existing);
  return 1;
}

function memHGetAll(key) {
  return memoryHash.get(key) || {};
}

async function ensureReady() {
  if (isReady || permanentlyFailed || REDIS_MODE === 'disabled') return;
  // passive wait; connectWithRetry has its own loop
  return;
}

// Public API wrappers decide whether to use Redis or memory fallback
async function geoAdd(key, entry) {
  await ensureReady();
  if (isReady && client) {
    try { return await client.geoAdd(key, entry); } catch { /* fallback */ }
  }
  return memGeoAdd(key, entry);
}

async function geoRadius(key, longitude, latitude, radiusMeters, withCoord = false) {
  await ensureReady();
  if (isReady && client) {
    try { return await client.geoRadius(key, { longitude, latitude }, radiusMeters, { WITHCOORD: withCoord }); }
    catch { /* fallback */ }
  }
  return memGeoRadius(key, longitude, latitude, radiusMeters);
}

async function hSet(key, obj) {
  await ensureReady();
  if (isReady && client) {
    try { return await client.hSet(key, obj); } catch { /* fallback */ }
  }
  return memHSet(key, obj);
}

async function hGetAll(key) {
  await ensureReady();
  if (isReady && client) {
    try { return await client.hGetAll(key); } catch { /* fallback */ }
  }
  return memHGetAll(key);
}

// Simple KV helpers (used for pricing quotes). Fallback: in-memory hash map namespace 'kv:'
function memSet(key, value, ttlSeconds) {
  memHSet('__kv__', { [key]: JSON.stringify({ v: value, exp: ttlSeconds ? Date.now() + ttlSeconds*1000 : null }) });
}
function memGet(key) {
  const all = memHGetAll('__kv__');
  if (!all[key]) return null;
  try {
    const parsed = JSON.parse(all[key]);
    if (parsed.exp && parsed.exp < Date.now()) { delete all[key]; return null; }
    return parsed.v;
  } catch { return null; }
}
async function setValue(key, value, ttlSeconds) {
  await ensureReady();
  if (isReady && client) {
    try {
      if (ttlSeconds) await client.set(key, JSON.stringify(value), { EX: ttlSeconds }); else await client.set(key, JSON.stringify(value));
      return;
    } catch { /* fallback */ }
  }
  memSet(key, value, ttlSeconds);
}
async function getValue(key) {
  await ensureReady();
  if (isReady && client) {
    try {
      const raw = await client.get(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch { /* fallback */ }
  }
  return memGet(key);
}
async function getRaw(key) {
  await ensureReady();
  if (isReady && client) {
    try { return await client.get(key); } catch { return null; }
  }
  const all = memHGetAll('__kv__');
  if (!all[key]) return null;
  try { const parsed = JSON.parse(all[key]); return parsed.v; } catch { return null; }
}

module.exports = {
  geoAdd,
  geoRadius,
  hSet,
  hGetAll,
  setValue,
  getValue,
  getRaw,
  async incr(key) {
    await ensureReady();
    if (isReady && client) {
      try { return await client.incr(key); } catch { /* fallback */ }
    }
    // Memory fallback: use hash namespace
    const all = memHGetAll('__kv__');
    let current = 0;
    if (all[key]) {
      try { const parsed = JSON.parse(all[key]); current = parseInt(parsed.v,10) || 0; } catch { current = 0; }
    }
    current += 1; memSet(key, String(current));
    return current;
  },
  async pexpire(key, ttlMs) {
    await ensureReady();
    if (isReady && client) {
      try { return await client.pExpire(key, ttlMs); } catch { /* fallback */ }
    }
    // Memory fallback: update stored exp if exists
    const all = memHGetAll('__kv__');
    if (all[key]) {
      try {
        const parsed = JSON.parse(all[key]);
        parsed.exp = Date.now() + ttlMs; // override
        all[key] = JSON.stringify(parsed);
      } catch { /* ignore */ }
    }
  },
  // Simple NX set with TTL (returns true if set, false if existing). Memory fallback maintains semantics.
  async setNX(key, ttlSeconds) {
    await ensureReady();
    if (isReady && client) {
      try {
        const res = await client.set(key, '1', { NX: true, EX: ttlSeconds });
        return res === 'OK';
      } catch { /* fallback */ }
    }
    // Memory fallback using __kv__ store
    const all = memHGetAll('__kv__');
    if (all[key]) {
      // Check expiry
      try {
        const parsed = JSON.parse(all[key]);
        if (!parsed.exp || parsed.exp > Date.now()) return false; // still valid -> treat as existing
      } catch { return false; }
    }
    memSet(key, '1', ttlSeconds);
    return true;
  },
  async publish(channel, message) {
    await ensureReady();
    if (isReady && client) {
      try { return await client.publish(channel, String(message)); } catch { return 0; }
    }
    return 0;
  },
  async subscribe(channel, handler) {
    await ensureSubscriber();
    if (subReady && subClient && subClient.subscribe) {
      try { return await subClient.subscribe(channel, (msg) => { try { handler(msg); } catch(_){}; }); } catch { return 0; }
    }
    return 0; // no-op when unavailable
  },
  raw: () => client,
  async loadScript(script) {
    await ensureReady();
    if (isReady && client && client.scriptLoad) {
      try { return await client.scriptLoad(script); } catch { return null; }
    }
    return null; // no-op fallback
  },
  async evalSha(sha, keys = [], args = []) {
    await ensureReady();
    if (isReady && client && client.evalSha) {
      try { return await client.evalSha(sha, { keys, arguments: args }); } catch { return null; }
    }
    return null; // no-op fallback
  },
  _fallback: { memoryGeo, memoryHash },
  status: () => ({
    enabled: REDIS_MODE !== 'disabled',
    optional: REDIS_MODE === 'optional',
    ready: isReady,
    subReady,
    permanentlyFailed,
    attempts: connectionAttempts,
    url: REDIS_URL
  }),
  async shutdown() {
    try { if (client) { await client.quit(); } } catch(_) {}
    try { if (subClient) { await subClient.quit(); } } catch(_) {}
  }
};
