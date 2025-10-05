// Phase 4: Feature flag service.
// Supports boolean & gradual rollout (percentage) flags.
// Source precedence: in-memory overrides > ENV JSON (FEATURE_FLAGS_JSON) > defaults.
// Flag JSON shape example:
//   { "newMatchingEngine": { "type":"boolean", "enabled":true }, "gradualOfferUI": { "type":"percent", "rollout":25 } }

const crypto = require('crypto');
const metrics = require('./metrics');
let cache; let lastRaw;
const overrides = new Map(); // manual runtime overrides (internal endpoint)
let redis = null; try { redis = require('./redisClient'); } catch(_) {}
const PERSIST_KEY = 'feature_flags:persisted';
const INVALIDATION_CHANNEL = 'feature_flags_invalidate';
let subInitialized = false;

function loadRaw() {
  const raw = process.env.FEATURE_FLAGS_JSON || '';
  if (raw === lastRaw && cache) return cache;
  lastRaw = raw;
  try { cache = raw ? JSON.parse(raw) : {}; } catch { cache = {}; }
  // Merge persisted flags (Redis hash) if available
  if (redis && redis.status().ready && redis.raw) {
    // best-effort; non-blocking
    try {
      // raw() exposes client; attempt HGETALL
      const client = redis.raw();
      if (client && client.hGetAll) {
        client.hGetAll(PERSIST_KEY).then(obj => {
          if (obj) {
            Object.entries(obj).forEach(([k,v]) => {
              try { cache[k] = JSON.parse(v); } catch(_) {}
            });
            metrics.feature_flag_defs_total = Object.keys(cache).length + overrides.size;
          }
        }).catch(()=>{});
      }
    } catch(_) {}
    if (!subInitialized && redis.subscribe) {
      try {
        redis.subscribe(INVALIDATION_CHANNEL, () => { cache = undefined; });
        subInitialized = true;
      } catch(_) {}
    }
  }
  metrics.feature_flag_defs_total = Object.keys(cache).length + overrides.size;
  return cache;
}

function computePercent(key, rollout, entityId) {
  // Stable hashing of entity identifier to decide enablement
  const h = crypto.createHash('sha256').update(String(entityId||'global')+':'+key).digest('hex');
  const slot = parseInt(h.slice(0,8),16) % 100; // 0-99
  return slot < rollout;
}

function isEnabled(key, ctx = {}) {
  metrics.feature_flag_eval_total = (metrics.feature_flag_eval_total||0)+1;
  if (overrides.has(key)) {
    const v = overrides.get(key);
    if (v === true) metrics.feature_flag_enabled_total = (metrics.feature_flag_enabled_total||0)+1;
    return !!v;
  }
  const all = loadRaw();
  const def = all[key];
  if (!def) return false;
  if (def.type === 'boolean') {
    const en = !!def.enabled; if (en) metrics.feature_flag_enabled_total = (metrics.feature_flag_enabled_total||0)+1; return en;
  }
  if (def.type === 'percent') {
    const en = computePercent(key, Number(def.rollout||0), ctx.entityId || ctx.userId || ctx.driverId || ctx.requestId);
    if (en) metrics.feature_flag_enabled_total = (metrics.feature_flag_enabled_total||0)+1; return en;
  }
  return false;
}

function overrideFlag(key, value) { overrides.set(key, !!value); metrics.feature_flag_defs_total = (metrics.feature_flag_defs_total||0)+1; persistIfPossible(key, { type:'boolean', enabled: !!value }); invalidateOthers(); }
function clearOverride(key) { overrides.delete(key); metrics.feature_flag_defs_total = (metrics.feature_flag_defs_total||0)-1; }
function listFlags() { const base = loadRaw(); const out = { ...base }; for (const [k,v] of overrides) out[k] = { type:'override', enabled: v }; return out; }

function persistIfPossible(key, def) {
  if (!redis || !redis.status().ready || !redis.raw) return;
  try { const client = redis.raw(); if (client && client.hSet) client.hSet(PERSIST_KEY, key, JSON.stringify(def)); } catch(_) {}
}
function invalidateOthers() {
  if (!redis || !redis.status().ready || !redis.raw) return;
  try { if (redis.publish) redis.publish(INVALIDATION_CHANNEL, '1'); } catch(_) {}
}

module.exports = { isEnabled, overrideFlag, clearOverride, listFlags };
