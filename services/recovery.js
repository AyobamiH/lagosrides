// Enhanced recovery logic: scan searching rides, expire stale offers, restart cascades.
const metrics = require('./metrics');
const logger = require('./logger');
let redisClient = null; try { redisClient = require('./redisClient'); } catch (_) {}
let Ride = null; try { Ride = require('../models/Ride'); } catch(_) {}
let startOfferCascade = null; try { ({ startOfferCascade } = require('./offerCascade')); } catch(_) {}

async function withRecoveryLock(task, opts = {}) {
  const ttlSec = opts.ttlSec || 45;
  const lockKey = 'recovery:lock';
  if (redisClient && redisClient.setNX) {
    try {
      const ok = await redisClient.setNX(lockKey, ttlSec);
      if (!ok) {
        metrics.recovery_lock_skipped_total = (metrics.recovery_lock_skipped_total||0) + 1;
        logger.warn('recovery_lock_contention');
        return { locked: false };
      }
    } catch (e) { logger.warn('recovery_lock_error', { error: e.message }); }
  }
  const start = Date.now();
  logger.info('recovery_start');
  try {
    const res = await task();
    metrics.recovery_runs_total = (metrics.recovery_runs_total||0) + 1;
    metrics.recovery_last_runtime_ms = Date.now() - start;
    logger.info('recovery_complete', { runtime_ms: metrics.recovery_last_runtime_ms });
    return { locked: true, ...res };
  } catch (e) {
    metrics.recovery_errors_total = (metrics.recovery_errors_total||0) + 1;
    logger.error('recovery_error', { error: e.message });
    throw e;
  }
}

const DEFAULT_RIDE_STUCK_MS = 30_000; // 30s
const OFFER_MAX_AGE_MS = 15_000; // 15s

async function recoverActiveRides(opts = {}) {
  const now = Date.now();
  if (!Ride) return { resumed:0, scanned:0, expired:0 };
  const stuckMs = opts.stuckMs || DEFAULT_RIDE_STUCK_MS;
  const cutoff = new Date(now - stuckMs);
  let rides = [];
  try {
    rides = await Ride.find({ status:'searching', createdAt: { $lt: cutoff } }).limit(200).lean();
  } catch (e) {
    logger.error('recovery_query_error', { error: e.message });
    return { resumed:0, scanned:0, expired:0 };
  }
  metrics.recovery_scanned_total += rides.length;
  let resumed = 0; let expired = 0;
  for (const r of rides) {
    try {
      const offers = Array.isArray(r.activeOffers) ? r.activeOffers : [];
      const fresh = [];
      for (const o of offers) {
        const createdAt = new Date(o.createdAt || r.createdAt || now);
        const age = now - createdAt.getTime();
        if (age > OFFER_MAX_AGE_MS) { expired++; metrics.offers_expired = (metrics.offers_expired||0)+1; }
        else fresh.push(o);
      }
      if (!fresh.length && startOfferCascade) {
        await startOfferCascade({ ride: { _id:r._id, riderId:r.riderId, cascadeConfig:r.cascadeConfig }, pickupPoint: r.pickupPoint, productType: r.productType, riderId: r.riderId, options: r.cascadeConfig, drivers: null, rid: 'recovery' });
        resumed++; metrics.recovery_resumed_total = (metrics.recovery_resumed_total||0)+1;
      }
    } catch (e) {
      metrics.recovery_errors_total = (metrics.recovery_errors_total||0) + 1;
      logger.warn('recovery_ride_error', { rideId: r._id?.toString?.(), error: e.message });
    }
  }
  return { resumed, scanned: rides.length, expired };
}

module.exports = { withRecoveryLock, recoverActiveRides };