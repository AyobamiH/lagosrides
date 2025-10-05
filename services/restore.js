// Generic integrity verification helper
function verifyIntegrity(doc, versionedIdField) {
  if (!doc || !doc.integrityHash) return true; // treat missing as unknown but not blocking restore
  try {
    const crypto = require('crypto');
    const { stableStringify } = require('../utils/stableJson');
    if (doc.integrityAlgo && doc.integrityAlgo !== 'sha256') return false;
    let hashTarget = doc.data;
    if (doc.integrityVersion >= 2) {
      // Archived snapshots for v2 already have _id removed & redacted; no further mutation needed
      if (hashTarget && hashTarget._id) { const { _id, ...rest } = hashTarget; hashTarget = rest; }
    }
    const stable = stableStringify(hashTarget);
    const hash = crypto.createHash('sha256').update(stable).digest('hex');
    return hash === doc.integrityHash;
  } catch (_) { return false; }
}

// Service function to restore an archived ride.
// Returns null if not found, { conflict: true, rideId } if active ride already exists,
// or { rideId, restored: true } on success.
async function restoreArchivedRide(id) {
  const ArchivedRide = require('../models/ArchivedRide');
  const Ride = require('../models/Ride');
  const archived = await ArchivedRide.findOne({ rideId: id });
  if (!archived) return null;
  const exists = await Ride.findById(id).lean();
  if (exists) return { conflict: true, rideId: id };
  const integrityOk = verifyIntegrity(archived, 'rideId');
  const data = { ...archived.data, _id: archived.rideId, restoredAt: new Date(), integrityVerified: integrityOk };
  await Ride.create(data);
  try {
    const { domainEvents } = require('./events');
    const { getContext } = require('./requestContext');
    const ctx = getContext();
    domainEvents.emit('ride.restore', { rideId: id, integrityOk, correlationId: ctx.requestId || null });
  } catch(_) {}
  return { rideId: id, restored: true, integrityOk };
}

// Restore archived payment
async function restoreArchivedPayment(id) {
  const ArchivedPayment = require('../models/ArchivedPayment');
  const Payment = require('../models/Payment');
  const archived = await ArchivedPayment.findOne({ paymentId: id });
  if (!archived) return null;
  const exists = await Payment.findById(id).lean();
  if (exists) return { conflict: true, paymentId: id };
  const integrityOk = verifyIntegrity(archived, 'paymentId');
  const data = { ...archived.data, _id: archived.paymentId, restoredAt: new Date(), integrityVerified: integrityOk };
  await Payment.create(data);
  try { const { domainEvents } = require('./events'); const { getContext } = require('./requestContext'); const ctx = getContext(); domainEvents.emit('payment.restore', { paymentId: id, integrityOk, correlationId: ctx.requestId||null }); } catch(_) {}
  return { paymentId: id, restored: true, integrityOk };
}

// Restore archived delivery
async function restoreArchivedDelivery(id) {
  const ArchivedDelivery = require('../models/ArchivedDelivery');
  const Delivery = require('../models/Delivery');
  const archived = await ArchivedDelivery.findOne({ deliveryId: id });
  if (!archived) return null;
  const exists = await Delivery.findById(id).lean();
  if (exists) return { conflict: true, deliveryId: id };
  const integrityOk = verifyIntegrity(archived, 'deliveryId');
  const data = { ...archived.data, _id: archived.deliveryId, restoredAt: new Date(), integrityVerified: integrityOk };
  await Delivery.create(data);
  try { const { domainEvents } = require('./events'); const { getContext } = require('./requestContext'); const ctx = getContext(); domainEvents.emit('delivery.restore', { deliveryId: id, integrityOk, correlationId: ctx.requestId||null }); } catch(_) {}
  return { deliveryId: id, restored: true, integrityOk };
}

module.exports = { restoreArchivedRide, restoreArchivedPayment, restoreArchivedDelivery };