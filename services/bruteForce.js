// Simple in-memory brute force tracking (per-process)
// key could be user:PHONE or driver:PHONE etc.
const attempts = new Map();
let redisClient = null; try { redisClient = require('./redisClient'); } catch(_){}

async function registerFailedAttempt(key) {
  const now = Date.now();
  if (redisClient && redisClient.status().ready && redisClient.getValue && redisClient.setValue) {
    try {
      const rec = (await redisClient.getValue(`bf:${key}`)) || { count: 0, lockUntil: 0 };
      if (rec.lockUntil && rec.lockUntil > now) return rec;
      rec.count += 1;
      if (rec.count >= 5) {
        rec.lockUntil = now + Math.min(15 * 60 * 1000, 2 ** (rec.count - 5) * 1000);
      }
      await redisClient.setValue(`bf:${key}`, rec, 60 * 30); // 30m TTL sliding
      return rec;
    } catch(_){}
  }
  const entry = attempts.get(key) || { count: 0, lockUntil: 0 };
  if (entry.lockUntil && entry.lockUntil > now) return entry;
  entry.count += 1;
  if (entry.count >= 5) entry.lockUntil = now + Math.min(15 * 60 * 1000, 2 ** (entry.count - 5) * 1000);
  attempts.set(key, entry);
  return entry;
}

async function resetAttempts(key) {
  if (redisClient && redisClient.status().ready && redisClient.setValue) {
    try { await redisClient.setValue(`bf:${key}`, { count: 0, lockUntil: 0 }, 60 * 30); } catch(_){}
  }
  attempts.delete(key);
}
async function getAttempt(key) {
  if (redisClient && redisClient.status().ready && redisClient.getValue) {
    try { return (await redisClient.getValue(`bf:${key}`)) || attempts.get(key); } catch(_){}
  }
  return attempts.get(key);
}

module.exports = { registerFailedAttempt, resetAttempts, getAttempt };