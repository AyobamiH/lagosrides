// Central configuration loader & validator with dynamic reload support for a subset of runtime-safe fields.
// Fails fast on missing critical secrets in production. Provides schema-driven validation & defaults.

const requiredInProd = [ 'JWT_SECRET', 'MONGODB_URI' ];

// Schema definition: key => { type, default, requiredInProd, pattern, allowed, parser, description, reloadable }
const schema = {
  PORT: { type:'int', default:5000, reloadable:false },
  MONGODB_URI: { type:'string', requiredInProd:true },
  JWT_SECRET: { type:'string', requiredInProd:true },
  JWT_SECRET_PREVIOUS: { type:'string', default:null },
  JWT_ISSUER: { type:'string', default:'ride-hailing-api' },
  JWT_AUDIENCE: { type:'string', default:'ride-clients' },
  INTERNAL_API_KEY: { type:'string', default:null },
  ADMIN_SHARED_SECRET: { type:'string', default:null },
  PRICING_STATELESS_ONLY: { type:'bool', default:false, reloadable:true },
  QUOTE_RATE_MAX: { type:'int', default:120, reloadable:true },
  QUOTE_RATE_WINDOW_MS: { type:'int', default:60000, reloadable:true },
  METRICS_ENABLE_LATENCY_HISTOS: { type:'bool', default:true, reloadable:true },
  OFFER_ACCEPT_P50_TARGET_MS: { type:'int', default:4000, reloadable:true },
  MATCH_LATENCY_P50_TARGET_MS: { type:'int', default:3000, reloadable:true },
  PRICE_DEGRADED: { type:'bool', default:false, reloadable:true },
  SURGE_DEGRADED: { type:'bool', default:false, reloadable:true },
  MATCHING_DEGRADED: { type:'bool', default:false, reloadable:true },
  RATE_LIMIT_CONFIG: { type:'json', default:null, reloadable:true },
  DRIVER_WARMUP_LIMIT: { type:'int', default:300 },
  LOG_LEVEL: { type:'string', default:'info', reloadable:true },
  LOG_SAMPLING: { type:'float', default:1.0, reloadable:true },
  DEFAULT_COUNTRY_CODE: { type:'string', default:'234' }
};

function coerce(entry, raw, name) {
  if (raw == null || raw === '') return entry.default ?? null;
  switch(entry.type) {
    case 'int': {
      const n = parseInt(raw, 10); if (Number.isNaN(n)) throw new Error(`Invalid integer for ${name}`); return n; }
    case 'float': { const f = parseFloat(raw); if (Number.isNaN(f)) throw new Error(`Invalid float for ${name}`); return f; }
    case 'bool': return /^(1|true|yes|on)$/i.test(raw);
    case 'json': { try { return JSON.parse(raw); } catch { throw new Error(`Invalid JSON for ${name}`); } }
    default: return raw;
  }
}

function loadConfigRaw() {
  const env = process.env.NODE_ENV || 'development';
  if (env === 'production') {
    const missing = requiredInProd.filter(k => !process.env[k]);
    if (missing.length) throw new Error('Missing required environment variables: ' + missing.join(','));
    if ((process.env.JWT_SECRET||'').includes('dev-secret')) throw new Error('Insecure JWT_SECRET default detected in production');
    // Secret strength checks (length entropy heuristics)
    if (process.env.PRICING_QUOTE_HMAC_SECRET && process.env.PRICING_QUOTE_HMAC_SECRET.length < 24) throw new Error('PRICING_QUOTE_HMAC_SECRET too short (<24 chars)');
    if (process.env.EVENT_BUS_DLQ_ENCRYPT_SECRET && process.env.EVENT_BUS_DLQ_ENCRYPT_SECRET.length < 32) throw new Error('EVENT_BUS_DLQ_ENCRYPT_SECRET too short (<32 chars)');
  }
  const out = { nodeEnv: env, vars: {}, derived: {} };
  for (const [name, def] of Object.entries(schema)) {
    try {
      out.vars[name] = coerce(def, process.env[name], name);
    } catch (e) {
      if (env === 'production') throw e; // strict in prod
      // In non-prod, surface but continue with default
      out.vars[name] = def.default ?? null;
      (console.warn||console.log)('[config] validation_warning', name, e.message);
    }
  }
  // Derived structured object for callers (back-compat shape)
  out.derived = {
    port: out.vars.PORT,
    mongoUri: process.env.MONGODB_URI,
    jwt: {
      secret: out.vars.JWT_SECRET,
      previous: out.vars.JWT_SECRET_PREVIOUS,
      issuer: out.vars.JWT_ISSUER,
      audience: out.vars.JWT_AUDIENCE
    },
    security: {
      internalKey: out.vars.INTERNAL_API_KEY,
      adminSharedSecret: out.vars.ADMIN_SHARED_SECRET
    },
    pricing: { statelessOnly: out.vars.PRICING_STATELESS_ONLY },
    rateLimits: {
      quote: { max: out.vars.QUOTE_RATE_MAX, windowMs: out.vars.QUOTE_RATE_WINDOW_MS }
    },
    degradation: {
      pricing: out.vars.PRICE_DEGRADED,
      surge: out.vars.SURGE_DEGRADED,
      matching: out.vars.MATCHING_DEGRADED
    },
    logging: { level: out.vars.LOG_LEVEL, sampling: out.vars.LOG_SAMPLING }
  };
  return out;
}

let current = loadConfigRaw();
let lastReload = Date.now();
const listeners = new Set();

function getConfig() { return current.derived; }
function getConfigMeta() { return { loadedAt: lastReload, raw: current.vars }; }

function reloadConfig({ onlyReloadables = true } = {}) {
  const next = loadConfigRaw();
  const changed = {};
  for (const [k,v] of Object.entries(next.vars)) {
    if (onlyReloadables && !(schema[k]?.reloadable)) continue;
    if (current.vars[k] !== v) changed[k] = { old: current.vars[k], new: v };
  }
  if (Object.keys(changed).length) {
    current = next; lastReload = Date.now();
    // Compute deterministic hash of raw vars for metrics & build info
    try {
      const crypto = require('crypto');
      const json = JSON.stringify(Object.keys(current.vars).sort().reduce((acc,k)=>{ acc[k]=current.vars[k]; return acc; },{}));
      const hash = crypto.createHash('sha256').update(json).digest('hex').slice(0,12);
      try {
        const metrics = require('./metrics');
        if (!metrics.build_info || typeof metrics.build_info !== 'object') {
          metrics.build_info = { version: process.env.APP_VERSION || null, configHash: hash };
        } else {
          metrics.build_info.configHash = hash;
          if (!metrics.build_info.version) metrics.build_info.version = process.env.APP_VERSION || null;
        }
      } catch(_) {}
    } catch(_) {}
    for (const fn of listeners) { try { fn({ changed, ts: lastReload }); } catch(_){} }
  }
  return changed;
}

function onConfigChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Optional file watcher for .env to trigger reload (non-production convenience)
function watchEnvFile(path = '.env') {
  if (process.env.NODE_ENV === 'production') return () => {};
  try {
    const fs = require('fs');
    if (!fs.existsSync(path)) return () => {};
    const handler = () => { reloadConfig(); };
    fs.watch(path, { persistent:false }, handler);
    return () => { try { fs.unwatchFile(path, handler); } catch(_){} };
  } catch(_) { return () => {}; }
}

module.exports = { getConfig, getConfigMeta, reloadConfig, onConfigChange, watchEnvFile, _schema: schema };