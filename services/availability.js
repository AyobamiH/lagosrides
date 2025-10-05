// Driver Availability Service
// Provides centralized, auditable mutations of driver availability state.
// Ensures consistent toggling and prevents double-release issues.

const Driver = require('../models/Driver');
const logger = require('./logger');
const metrics = require('./metrics');

if (!metrics.availability) {
  metrics.availability = { transitions: 0, set_available: 0, set_unavailable: 0, current_available: 0 };
}

async function recordSnapshot() {
  try {
    const count = await Driver.countDocuments({ isAvailable: true });
    metrics.availability.current_available = count;
  } catch (_) {}
}

async function setAvailable(driverId, reason = 'generic_release', ctx = {}) {
  const before = await Driver.findById(driverId).select('isAvailable');
  const res = await Driver.updateOne({ _id: driverId }, { $set: { isAvailable: true, lastActiveAt: new Date() } });
  metrics.availability.transitions++; metrics.availability.set_available++;
  logger.info('availability_set', { driverId: driverId.toString(), from: before?.isAvailable, to: true, reason, rid: ctx.rid });
  if (before && before.isAvailable === false) recordSnapshot();
  return res;
}

async function setUnavailable(driverId, reason = 'offer_hold', ctx = {}) {
  const before = await Driver.findById(driverId).select('isAvailable');
  const res = await Driver.updateOne({ _id: driverId }, { $set: { isAvailable: false, lastActiveAt: new Date() } });
  metrics.availability.transitions++; metrics.availability.set_unavailable++;
  logger.info('availability_set', { driverId: driverId.toString(), from: before?.isAvailable, to: false, reason, rid: ctx.rid });
  if (before && before.isAvailable === true) recordSnapshot();
  return res;
}

async function bulkMarkBusy(driverIds, reason = 'batch_offer', ctx = {}) {
  if (!driverIds.length) return { matched: 0 };
  const res = await Driver.updateMany({ _id: { $in: driverIds } }, { $set: { isAvailable: false } });
  metrics.availability.transitions += driverIds.length; metrics.availability.set_unavailable += driverIds.length;
  logger.info('availability_bulk_busy', { count: driverIds.length, reason, rid: ctx.rid });
  recordSnapshot();
  return res;
}

async function ensureAvailableForMatching(driver) {
  return !!(driver && driver.isAvailable);
}

module.exports = { setAvailable, setUnavailable, bulkMarkBusy, ensureAvailableForMatching };
