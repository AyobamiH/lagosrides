// Periodic / on-demand archival integrity audit
// Scans a sample of archived rides, recomputes hash, updates metrics counters.

const crypto = require('crypto');
const ArchivedRide = require('../models/ArchivedRide');
const ArchivedPayment = require('../models/ArchivedPayment');
const ArchivedDelivery = require('../models/ArchivedDelivery');
const metrics = require('./metrics');
const { stableStringify } = require('../utils/stableJson');

function hashFor(doc) {
  // Chain hashing: incorporate previous archived hash if present (stored on doc.previousIntegrityHash) for tamper-evident sequence.
  const base = stableStringify(doc.data);
  const prev = doc.previousIntegrityHash || '';
  return crypto.createHash('sha256').update(prev + '|' + base).digest('hex');
}

function verifyDocs(docs, { verifiedKey, mismatchKey, missingKey }) {
  let verified = 0, mismatched = 0, missing = 0;
  for (const doc of docs) {
    if (!doc.integrityHash) { missing++; continue; }
    if (doc.integrityAlgo && doc.integrityAlgo !== 'sha256') { mismatched++; continue; }
    try {
      const hash = hashFor(doc);
      if (hash === doc.integrityHash) verified++; else mismatched++;
    } catch(_) { mismatched++; }
  }
  metrics[verifiedKey] = (metrics[verifiedKey] || 0) + verified;
  metrics[mismatchKey] = (metrics[mismatchKey] || 0) + mismatched;
  metrics[missingKey] = (metrics[missingKey] || 0) + missing;
  return { verified, mismatched, missing };
}

async function auditArchivedRides({ limit = 50 } = {}) {
  const sample = await ArchivedRide.aggregate([{ $sample: { size: limit } }]);
  const { verified, mismatched, missing } = verifyDocs(sample, {
    verifiedKey: 'archive_audit_verified',
    mismatchKey: 'archive_audit_mismatch',
    missingKey: 'archive_audit_missing'
  });
  let correlationId = null; try { const { getContext } = require('./requestContext'); correlationId = getContext().requestId || null; } catch(_) {}
  return { entity: 'ride', scanned: sample.length, verified, mismatched, missingHash: missing, correlationId };
}

async function auditArchivedPayments({ limit = 50 } = {}) {
  const sample = await ArchivedPayment.aggregate([{ $sample: { size: limit } }]);
  const { verified, mismatched, missing } = verifyDocs(sample, {
    verifiedKey: 'payment_archive_audit_verified',
    mismatchKey: 'payment_archive_audit_mismatch',
    missingKey: 'payment_archive_audit_missing'
  });
  let correlationId = null; try { const { getContext } = require('./requestContext'); correlationId = getContext().requestId || null; } catch(_) {}
  return { entity: 'payment', scanned: sample.length, verified, mismatched, missingHash: missing, correlationId };
}

async function auditArchivedDeliveries({ limit = 50 } = {}) {
  const sample = await ArchivedDelivery.aggregate([{ $sample: { size: limit } }]);
  const { verified, mismatched, missing } = verifyDocs(sample, {
    verifiedKey: 'delivery_archive_audit_verified',
    mismatchKey: 'delivery_archive_audit_mismatch',
    missingKey: 'delivery_archive_audit_missing'
  });
  let correlationId = null; try { const { getContext } = require('./requestContext'); correlationId = getContext().requestId || null; } catch(_) {}
  return { entity: 'delivery', scanned: sample.length, verified, mismatched, missingHash: missing, correlationId };
}

module.exports = { auditArchivedRides, auditArchivedPayments, auditArchivedDeliveries };