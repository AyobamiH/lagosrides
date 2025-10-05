// Structured logger built atop pino (falls back to minimal console JSON if pino unavailable)
// Adds: sampling, PII redaction, context (requestId) propagation via AsyncLocalStorage.
const { getContext } = require('./requestContext');
let pino; let pinoHttp; try { pino = require('pino'); pinoHttp = require('pino-http'); } catch(_) { /* optional dependency resolution */ }

const LEVEL = process.env.LOG_LEVEL || 'info';
const SAMPLE_RATE = parseFloat(process.env.LOG_SAMPLING || '1'); // 0..1
const PII_FIELDS = ['phone','email','password','passwordHash','token','accessToken','refreshToken','authorization'];

function redactValue(key, value) {
  if (PII_FIELDS.includes(String(key).toLowerCase())) return '[REDACTED]';
  return value;
}

function recursiveRedact(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return obj;
  if (Array.isArray(obj)) return obj.map(v => recursiveRedact(v, depth + 1));
  const out = {}; for (const k of Object.keys(obj)) { out[k] = recursiveRedact(redactValue(k, obj[k]), depth + 1); }
  return out;
}

function shouldSample() { return SAMPLE_RATE >= 1 || Math.random() < SAMPLE_RATE; }

let coreLogger;
const metrics = (() => { try { return require('./metrics'); } catch(_) { return {}; } })();
if (pino) {
  coreLogger = pino({ level: LEVEL, redact: { paths: ['req.headers.authorization','req.headers.cookie'], censor: '[REDACTED]' } });
} else {
  coreLogger = {
    child: (b) => ({ info:(o,m)=>console.log(JSON.stringify({ level:'info', msg:m, ...b, ...o })), warn:(o,m)=>console.log(JSON.stringify({ level:'warn', msg:m, ...b, ...o })), error:(o,m)=>console.error(JSON.stringify({ level:'error', msg:m, ...b, ...o })) }),
    info: (o,m) => console.log(JSON.stringify({ level:'info', msg:m, ...o })),
    warn: (o,m) => console.log(JSON.stringify({ level:'warn', msg:m, ...o })),
    error: (o,m) => console.error(JSON.stringify({ level:'error', msg:m, ...o }))
  };
}

function baseFields(extra) {
  const ctx = getContext();
  const out = { t: Date.now(), ...ctx };
  if (process.env.APP_VERSION) out.appVersion = process.env.APP_VERSION;
  return extra ? { ...out, ...extra } : out;
}

function log(level, event, meta) {
  if (!shouldSample()) return;
  const payloadObj = baseFields({ event, ...meta });
  const payload = recursiveRedact(payloadObj);
  // Guard against oversized log objects (approx threshold 50KB serialized)
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length > 50 * 1024) {
      metrics.log_events_dropped_oversize = (metrics.log_events_dropped_oversize||0)+1;
      return; // drop oversize
    }
    metrics.log_events_total = (metrics.log_events_total||0)+1;
    coreLogger[level](payload, event);
  } catch(_) {
    metrics.log_events_dropped_internal = (metrics.log_events_dropped_internal||0)+1;
  }
}

function child(bindings = {}) {
  const bound = coreLogger.child ? coreLogger.child(bindings) : null;
  return {
    info: (event, meta) => log('info', event, { ...bindings, ...meta }),
    warn: (event, meta) => log('warn', event, { ...bindings, ...meta }),
    error: (event, meta) => log('error', event, { ...bindings, ...meta }),
    debug: (event, meta) => log('debug', event, { ...bindings, ...meta }),
    _pino: bound
  };
}

module.exports = {
  info: (e,m) => log('info', e, m),
  warn: (e,m) => log('warn', e, m),
  error: (e,m) => log('error', e, m),
  debug: (e,m) => log('debug', e, m),
  child,
  pinoHttpMiddleware: function buildPinoHttp() {
    if (!pinoHttp) return (req,_res,next) => next();
    return pinoHttp({ logger: coreLogger, autoLogging: false, customProps: () => baseFields() });
  },
  _setLevel: (lvl) => { try { if (coreLogger && coreLogger.level) coreLogger.level = lvl; } catch(_) {} },
  pinoCore: coreLogger
};
