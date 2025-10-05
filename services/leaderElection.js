// Simple leader election / singleton task coordinator.
// Uses Redis setNX with TTL for distributed leader lock; falls back to in-process flag if Redis unavailable.
// Export: isLeader(), startLeaderLoop(taskName, fn, intervalMs) to ensure only leader runs fn.

let redis = null; try { redis = require('./redisClient'); } catch(_) {}
const LEASE_KEY_PREFIX = 'leader:task:';
const DEFAULT_TTL_MS = parseInt(process.env.LEADER_LEASE_TTL_MS || '30000', 10);
const RENEW_EVERY_MS = parseInt(process.env.LEADER_RENEW_EVERY_MS || '15000', 10);
const localLeases = new Map(); // task -> { own:boolean, last:boolean }
const metrics = require('./metrics');

async function tryAcquire(task, ttlMs = DEFAULT_TTL_MS) {
  const key = LEASE_KEY_PREFIX + task;
  if (redis && redis.status().ready && redis.setNX) {
    try {
      const ok = await redis.setNX(key, Math.ceil(ttlMs/1000));
      if (ok) { metrics.leader_acquired_total = (metrics.leader_acquired_total||0)+1; return true; }
      return false;
    } catch(_) { /* fall through */ }
  }
  // Fallback: single-process assumption
  if (!localLeases.has(task)) { localLeases.set(task, { own:true }); metrics.leader_acquired_total = (metrics.leader_acquired_total||0)+1; return true; }
  return localLeases.get(task).own === true;
}

async function renew(task, ttlMs = DEFAULT_TTL_MS) {
  const key = LEASE_KEY_PREFIX + task;
  if (redis && redis.status().ready && redis.pexpire) {
    try { await redis.pexpire(key, ttlMs); return true; } catch(_) { return false; }
  }
  return true; // local always ok
}

function isLeader(task) {
  const rec = localLeases.get(task);
  return !!rec?.own;
}

function startLeaderLoop(task, fn, intervalMs, { leaseTtlMs = DEFAULT_TTL_MS } = {}) {
  const tick = async () => {
    try {
      let have = isLeader(task);
      if (!have) have = await tryAcquire(task, leaseTtlMs);
      else await renew(task, leaseTtlMs);
      if (have) {
        metrics.leader_loops_executed_total = (metrics.leader_loops_executed_total||0)+1;
        await fn();
      } else {
        metrics.leader_missed_total = (metrics.leader_missed_total||0)+1;
      }
    } catch(e) {
      metrics.leader_errors_total = (metrics.leader_errors_total||0)+1;
    }
  };
  const handle = setInterval(tick, intervalMs);
  handle.unref?.();
  try { require('./intervalRegistry').register(handle); } catch(_) {}
  // Run one immediate attempt (non-blocking)
  tick();
  return () => clearInterval(handle);
}

module.exports = { startLeaderLoop, isLeader, tryAcquire };