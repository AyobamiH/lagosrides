// Periodic watchdog to release stale driver holds (drivers marked unavailable but not attached to active rides/offers).
// Simplistic heuristic: driver unavailable for > HOLD_MAX_MS without being a current ride.driver and not present in any pending offer.

const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
const { setAvailable } = require('./availability');
const logger = require('./logger');

const HOLD_MAX_MS = parseInt(process.env.DRIVER_HOLD_MAX_MS || '600000', 10); // 10 minutes default
let intervalRef;
const { register } = require('./intervalRegistry');

async function scanAndRelease() {
  const cutoff = new Date(Date.now() - HOLD_MAX_MS);
  // Find drivers unavailable whose lastActiveAt < cutoff
  const candidates = await Driver.find({ isAvailable: false, lastActiveAt: { $lt: cutoff } }).limit(200).lean();
  if (!candidates.length) return;
  // Build set of driverIds involved in active rides or pending offers
  const ids = candidates.map(c => c._id);
  const rides = await Ride.find({ status: { $in: ['searching','offer_pending','assigned','en_route_to_pickup','arrived_pickup','on_trip'] }, $or: [ { driver: { $in: ids } }, { 'offers.driver': { $in: ids }, 'offers.status': 'pending' } ] }).lean();
  const protectedIds = new Set();
  for (const r of rides) {
    if (r.driver) protectedIds.add(r.driver.toString());
    for (const o of (r.offers||[])) if (o.status === 'pending') protectedIds.add(o.driver.toString());
  }
  for (const c of candidates) {
    if (!protectedIds.has(c._id.toString())) {
      await setAvailable(c._id, 'watchdog_release');
    }
  }
  logger.info('hold_watchdog_run', { scanned: candidates.length, released: candidates.filter(c => !protectedIds.has(c._id.toString())).length });
}

function startHoldWatchdog() {
  if (intervalRef) return;
  intervalRef = setInterval(scanAndRelease, 60 * 1000); // every minute
  intervalRef.unref?.();
  register(intervalRef);
}
function stopHoldWatchdog() { if (intervalRef) { clearInterval(intervalRef); intervalRef = null; } }

module.exports = { startHoldWatchdog, stopHoldWatchdog };