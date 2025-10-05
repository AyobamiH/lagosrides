const crypto = require('crypto');
const ArchivedRide = require('../models/ArchivedRide');
const Ride = require('../models/Ride');
const { stableStringify } = require('../utils/stableJson');
const { deepDiff } = require('../utils/deepDiff');

// objectDiff replaced by deepDiff utility for recursive path-level diffs.

async function diffArchivedRide(id) {
  const archived = await ArchivedRide.findOne({ rideId: id }).lean();
  if (!archived) return null;
  const stable = stableStringify(archived.data);
  const recomputed = crypto.createHash('sha256').update(stable).digest('hex');
  const integrityOk = archived.integrityHash === recomputed;
  const live = await Ride.findById(id).lean();
  let liveDiff = null;
  if (live) liveDiff = deepDiff(archived.data, live.toObject ? live.toObject() : live, { limit: 250 });
  return {
    rideId: id,
    integrityOk,
    storedHash: archived.integrityHash,
    recomputedHash: recomputed,
    quarantined: archived.quarantined || false,
    archiveDiff: [], // (placeholder: could diff from original persisted version if we stored baseline versions)
    livePresent: !!live,
    liveDiff
  };
}

async function quarantineArchivedRide(id, reason='manual_quarantine') {
  const archived = await ArchivedRide.findOne({ rideId: id });
  if (!archived) return null;
  if (!archived.quarantined) {
    archived.quarantined = true;
    archived.quarantinedAt = new Date();
    archived.quarantineReason = reason;
    await archived.save();
    try {
      const metrics = require('./metrics');
      metrics.archive_quarantined_total = (metrics.archive_quarantined_total || 0) + 1;
    } catch(_) {}
  }
  return { rideId: id, quarantined: true, reason: archived.quarantineReason, at: archived.quarantinedAt };
}

module.exports = { diffArchivedRide, quarantineArchivedRide };
