// Housekeeping & data integrity scheduled tasks
// - Expire abandoned rides stuck in searching/offer_pending beyond threshold
// - Prune oversized offers arrays (prevent unbounded growth)
// - Archive completed rides older than retention window (copy to ArchivedRide then delete original when enabled)

const Ride = require('../models/Ride');
const { setAvailable } = require('./availability');
const logger = require('./logger');
const metrics = require('./metrics');

if (!metrics.housekeeping) metrics.housekeeping = { expired: 0, offers_pruned: 0, archived: 0 };

// Configurable thresholds
const EXPIRE_THRESHOLD_MIN = parseInt(process.env.RIDE_EXPIRE_THRESHOLD_MIN || '8', 10); // minutes searching before expiration
const OFFERS_MAX_LEN = parseInt(process.env.RIDE_OFFERS_MAX_LEN || '25', 10); // cap offers array length
const ARCHIVE_AFTER_DAYS = parseInt(process.env.RIDE_ARCHIVE_AFTER_DAYS || '90', 10);
const ARCHIVE_PURGE_AFTER_DAYS = parseInt(process.env.RIDE_ARCHIVE_PURGE_AFTER_DAYS || '365', 10); // retention for archived collection
const HOUSEKEEP_INTERVAL_MS = parseInt(process.env.HOUSEKEEP_INTERVAL_MS || '60000', 10); // run every minute
const { register } = require('./intervalRegistry');

let intervalHandle;
let leaderStop = null; // leader election cancel

async function expireStaleRides(cutoff) {
  const query = {
    status: { $in: ['searching','offer_pending'] },
    createdAt: { $lt: cutoff }
  };
  const stale = await Ride.find(query).limit(200).exec(); // batch size
  for (const ride of stale) {
    // Release any holds (drivers in offers with pending/expired states already mostly released; ensure release of driver field if assigned unexpected)
    ride.status = 'expired';
    await ride.save();
    metrics.housekeeping.expired++;
    if (ride.driver) { try { await setAvailable(ride.driver, 'ride_expired_housekeep'); } catch (_) {} }
    logger.warn('ride_expired_housekeep', { rideId: ride._id.toString(), age_min: ((Date.now()-ride.createdAt.getTime())/60000).toFixed(2) });
  }
  return stale.length;
}

async function pruneOversizedOffers() {
  // Detect documents where offers length exceeds cap by checking existence of index OFFERS_MAX_LEN
  const field = `offers.${OFFERS_MAX_LEN}`; // zero-based indexing -> existence means length > OFFERS_MAX_LEN
  const oversized = await Ride.find({ [field]: { $exists: true } }).select('_id offers').limit(200).exec();
  for (const ride of oversized) {
    if (ride.offers.length > OFFERS_MAX_LEN) {
      const removed = ride.offers.splice(0, ride.offers.length - OFFERS_MAX_LEN); // remove oldest
      await ride.save();
      metrics.housekeeping.offers_pruned += removed.length;
      logger.warn('offers_pruned', { rideId: ride._id.toString(), removed: removed.length, kept: ride.offers.length });
    }
  }
  return oversized.length;
}

const ARCHIVE_ENABLED = (process.env.RIDE_ARCHIVE_ENABLED || 'false').toLowerCase() === 'true';
const ARCHIVE_BATCH_LIMIT = parseInt(process.env.RIDE_ARCHIVE_BATCH_LIMIT || '200', 10);

let ArchivedRideModel; // lazy require to avoid circulars in tests
const crypto = require('crypto');
const { stableStringify } = require('../utils/stableJson');

const { startSpan } = require('../observability/tracing');
const { domainEvents } = require('./events');

async function archiveOldRides(cutoff) {
  const criteria = { status: { $in: ['completed','cancelled','expired'] }, updatedAt: { $lt: cutoff } };
  if (!ARCHIVE_ENABLED) {
    // Scan only for observability
    const scanCount = await Ride.countDocuments(criteria);
    if (scanCount) logger.info('archive_scan', { candidates: scanCount, enabled: false });
    return 0;
  }
  if (!ArchivedRideModel) ArchivedRideModel = require('../models/ArchivedRide');
  // Also allow createdAt < cutoff fallback in case updatedAt not preserved in manual injections (test fixtures)
  const altCriteria = { $or: [ { updatedAt: criteria.updatedAt }, { createdAt: criteria.updatedAt } ], status: criteria.status };
  const candidates = await Ride.find(altCriteria).sort({ updatedAt: 1 }).limit(ARCHIVE_BATCH_LIMIT).lean().exec();
  if (!candidates.length) return 0;
  const bulkArchive = ArchivedRideModel.collection.initializeUnorderedBulkOp();
  const bulkDelete = Ride.collection.initializeUnorderedBulkOp();
  for (const ride of candidates) {
  // Build canonical snapshot including new monetary fields (finalFare, adjustments) but excluding volatile Mongo internals
  const snapshot = { ...ride };
  // Data minimization & PII redaction tracking (treat snapshot as dynamic object)
  const piiRemoved = [];
  if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'phone') && snapshot['phone']) { delete snapshot['phone']; piiRemoved.push('phone'); }
  // Defensive nested removal (if denormalized fields ever appear)
  // Note: ride.rider and ride.driver are ObjectId references (phones not embedded in Ride schema).
  if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'passwordHash') && snapshot['passwordHash']) { delete snapshot['passwordHash']; piiRemoved.push('passwordHash'); }
  // Ensure _id stored as rideId separately; remove _id from snapshot to avoid double inclusion differences
  delete snapshot._id;
  // Explicitly include finalFare & adjustments in case lean() excluded undefined
  snapshot.finalFare = ride.finalFare || null;
  // Cast to any for adjustments normalization
  /** @type {any} */(snapshot).adjustments = Array.isArray(ride.adjustments) ? ride.adjustments.map(a => ({ type:a.type, amount:a.amount, currency:a.currency, note:a.note||null, actor:a.actor||null })) : [];
  // Remove volatile fields that should not affect integrity across migrations
  delete snapshot.__v;
  const json = stableStringify(snapshot);
    const integrityHash = crypto.createHash('sha256').update(json).digest('hex');
    // Fetch last archived doc hash (lightweight). Non-blocking errors ignored.
    let prevHash = null; try { if (ArchivedRideModel) { const last = await ArchivedRideModel.findOne({}).sort({ archivedAt: -1 }).select('integrityHash').lean(); prevHash = last?.integrityHash || null; } } catch(_) {}
    bulkArchive.insert({
      rideId: ride._id,
      archivedAt: new Date(),
      status: ride.status,
      completedAt: ride.completedAt || null,
      updatedAt: ride.updatedAt,
      data: snapshot, // store canonical snapshot exactly as hashed
      integrityHash,
      integrityAlgo: 'sha256',
      integrityVersion: 2,
      previousIntegrityHash: prevHash,
      canonicalVersion: 1,
      piiFields: piiRemoved,
      redacted: piiRemoved.length > 0,
      redactionVersion: piiRemoved.length ? 1 : 0
    });
    bulkDelete.find({ _id: ride._id }).deleteOne();
  }
  return await startSpan('ride.archive.batch', async () => {
    try {
      await bulkArchive.execute();
      await bulkDelete.execute();
      metrics.housekeeping.archived += candidates.length;
  logger.info('rides_archived', { count: candidates.length });
      domainEvents.emit('ride.archive.batch', { count: candidates.length });
      return candidates.length;
    } catch (e) {
      logger.error('archive_failed', { error: e.message, stack: e.stack });
      return 0;
    }
  }, { batchSize: candidates.length });
}

async function purgeVeryOldArchives(cutoff) {
  if (!ArchivedRideModel) ArchivedRideModel = require('../models/ArchivedRide');
  // Only purge if retention > archive window to avoid immediate delete
  if (ARCHIVE_PURGE_AFTER_DAYS <= ARCHIVE_AFTER_DAYS) return 0;
  const q = { archivedAt: { $lt: cutoff }, quarantined: { $ne: true } };
  const toDelete = await ArchivedRideModel.find(q).select('_id').limit(500).lean();
  if (!toDelete.length) return 0;
  const ids = toDelete.map(d => d._id);
  await ArchivedRideModel.deleteMany({ _id: { $in: ids } });
  if (!metrics.housekeeping.purged) metrics.housekeeping.purged = 0;
  metrics.housekeeping.purged += ids.length;
  logger.info('archives_purged', { count: ids.length });
  return ids.length;
}

async function runHousekeepingCycle() {
  try {
    const now = Date.now();
    const expireCutoff = new Date(now - EXPIRE_THRESHOLD_MIN * 60000);
    const archiveCutoff = new Date(now - ARCHIVE_AFTER_DAYS * 86400000);
    const purgeCutoff = new Date(now - ARCHIVE_PURGE_AFTER_DAYS * 86400000);
    await expireStaleRides(expireCutoff);
    await pruneOversizedOffers();
  // Rides archival (already applies minimization inside archiveOldRides)
  await archiveOldRides(archiveCutoff);
  // Update redaction coverage gauge (best-effort)
  try {
    if (ARCHIVE_ENABLED) {
      if (!ArchivedRideModel) ArchivedRideModel = require('../models/ArchivedRide');
      const [total, redacted] = await Promise.all([
        ArchivedRideModel.countDocuments(),
        ArchivedRideModel.countDocuments({ redacted: true })
      ]);
      const ratio = total ? (redacted / total) : 0;
      // expose as instantaneous gauge
      metrics.ride_archive_redaction_coverage_ratio = ratio;
    }
  } catch (_) { /* ignore metric errors */ }
  // Payments & Deliveries archival (data minimization handled in respective modules)
  try { const { archiveOldPayments } = require('./paymentArchival'); await archiveOldPayments(now); } catch(_) {}
  try { const { archiveOldDeliveries } = require('./deliveryArchival'); await archiveOldDeliveries(now); } catch(_) {}
    await purgeVeryOldArchives(purgeCutoff);
  } catch (e) {
    logger.error('housekeeping_error', { error: e.message, stack: e.stack });
  }
}

function startHousekeeping() {
  if (intervalHandle || leaderStop) return;
  // Use leader election so only one instance performs housekeeping.
  try {
    const { startLeaderLoop } = require('./leaderElection');
    leaderStop = startLeaderLoop('housekeeping', runHousekeepingCycle, HOUSEKEEP_INTERVAL_MS, { leaseTtlMs: HOUSEKEEP_INTERVAL_MS * 2 });
    logger.info('housekeeping_leader_loop_started', { interval_ms: HOUSEKEEP_INTERVAL_MS });
  } catch (e) {
    // Fallback: local interval (single instance)
    intervalHandle = setInterval(runHousekeepingCycle, HOUSEKEEP_INTERVAL_MS);
    intervalHandle.unref?.(); register(intervalHandle);
    logger.warn('housekeeping_leader_fallback_singleton', { error: e.message });
  }
}

function stopHousekeeping() { if (intervalHandle) clearInterval(intervalHandle); intervalHandle = null; if (leaderStop) { try { leaderStop(); } catch(_) {} leaderStop = null; } }

module.exports = { startHousekeeping, stopHousekeeping, runHousekeepingCycle };