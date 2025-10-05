// Central rate limit configuration loader.
// Reads JSON from RATE_LIMIT_CONFIG env or falls back to defaults.
// Shape: { defaults: { windowMs, limit }, routes: { '<method> <pathPrefix>': { windowMs, limit, key: 'ip|user|driver' } } }
// Path matching: first route whose pathPrefix is a prefix of req.originalUrl (exact method match or '*').

let cached; let lastRaw;
function loadConfig() {
  const raw = process.env.RATE_LIMIT_CONFIG;
  if (raw !== lastRaw) { cached = undefined; lastRaw = raw; }
  if (cached) return cached;
  try {
    if (raw) {
      cached = JSON.parse(raw);
      return cached;
    }
  } catch(e) { /* fall through to defaults */ }
  cached = {
      defaults: { windowMs: 60_000, limit: 120 },
      routes: {
        'POST /api/pricing/quote': { windowMs: 60_000, limit: 120, key: 'ip' },
        'POST /api/v1/ride/request': { windowMs: 60_000, limit: 30, key: 'user' },
        'PATCH /api/v1/rides/': { windowMs: 60_000, limit: 30, key: 'user' },
        'PATCH /api/driver/location': { windowMs: 60_000, limit: 120, key: 'driver' }
      }
    };
  return cached;
}
function reset() { cached = undefined; }

function selectPolicy(req) {
  const cfg = loadConfig();
  const method = req.method.toUpperCase();
  const path = req.originalUrl.split('?')[0];
  let match = null;
  for (const [key, policy] of Object.entries(cfg.routes || {})) {
    const [m, prefix] = key.split(' ');
    if (m !== '*' && m !== method) continue;
    if (path.startsWith(prefix)) { match = policy; break; }
  }
  if (!match) match = cfg.defaults || { windowMs: 60000, limit: 60, key: 'ip' };
  return match;
}

module.exports = { loadConfig, selectPolicy, reset };
