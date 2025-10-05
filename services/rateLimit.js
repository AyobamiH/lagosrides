// Redis-based sliding window rate limiting utility with fallback to token bucket fixed window.
let redis = null; try { redis = require('./redisClient'); } catch(_){}
const { selectPolicy } = require('./rateLimitConfig');

// Pre-load Lua script (sliding window): returns {current, firstTimestamp}
// Keys: [key]
// ARGV: windowMs, limit, now
// Maintains a sorted set of timestamps, prunes older than window
let luaSha = null;
const LUA_SCRIPT = `
local key=KEYS[1]
local window=tonumber(ARGV[1])
local limit=tonumber(ARGV[2])
local now=tonumber(ARGV[3])
-- prune
redis.call('ZREMRANGEBYSCORE', key, 0, now-window)
local count=redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, now .. '-' .. count)
  count = count + 1
end
local first=redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local firstScore = first[2] or now
redis.call('PEXPIRE', key, window)
return {count, firstScore}
`;

async function ensureScript() {
  if (!redis || !redis.status().ready || !redis.loadScript) return null;
  if (luaSha) return luaSha;
  try { luaSha = await redis.loadScript(LUA_SCRIPT); } catch(_) {}
  return luaSha;
}

const localWindows = new Map(); // key -> { ts: number[] }

async function consume({ key, limit, windowMs }) {
  const now = Date.now();
  if (redis && redis.status().ready && redis.evalSha) {
    try {
      const sha = await ensureScript();
      if (sha) {
        const resp = await redis.evalSha(sha, [ `rl_sw:${key}` ], [ windowMs, limit, now ]);
        if (Array.isArray(resp)) {
          const current = Number(resp[0]);
          const first = Number(resp[1]) || now;
          const resetIn = Math.max(0, (first + windowMs) - now);
          return { allowed: current <= limit, remaining: Math.max(0, limit - current), resetIn };
        }
      }
    } catch(_) {}
  }
  // Fallback: simple sliding window in memory
  const bucket = localWindows.get(key) || { ts: [] };
  bucket.ts = bucket.ts.filter(t => now - t < windowMs);
  let allowed;
  if (bucket.ts.length < limit) {
    bucket.ts.push(now);
    allowed = true;
  } else {
    allowed = false; // capacity reached
  }
  localWindows.set(key, bucket);
  const first = bucket.ts[0] || now;
  const resetIn = Math.max(0, (first + windowMs) - now);
  return { allowed, remaining: Math.max(0, limit - bucket.ts.length), resetIn };
}

function deriveKey(policy, req) {
  switch (policy.key) {
    case 'user': return req.user?.sub || req.ip;
    case 'driver': return req.user?.sub || req.ip;
    case 'ip':
    default: return req.ip;
  }
}

function middleware(options = {}) {
  return async (req, res, next) => {
    try {
      const policy = options.limit ? options : selectPolicy(req); // explicit override allows legacy usage
      const key = (options.keyBuilder ? options.keyBuilder(req) : deriveKey(policy, req)) + ':' + (policy.segment || 'g');
      const r = await consume({ key, limit: policy.limit, windowMs: policy.windowMs });
      res.setHeader('X-RateLimit-Limit', policy.limit);
      res.setHeader('X-RateLimit-Remaining', r.remaining);
      res.setHeader('X-RateLimit-Reset', Date.now() + r.resetIn);
      try { const metrics = require('./metrics'); if (r.allowed) metrics.rate_limit_allow_total = (metrics.rate_limit_allow_total||0)+1; else metrics.rate_limit_block_total = (metrics.rate_limit_block_total||0)+1; } catch(_) {}
      if (!r.allowed) return res.status(429).json({ error: 'rate_limited' });
      next();
    } catch (e) { return res.status(500).json({ error:'internal_error' }); }
  };
}

module.exports = { consume, middleware };
