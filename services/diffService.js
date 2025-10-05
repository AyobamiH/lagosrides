const ArchivedRide = require('../models/ArchivedRide');
const ArchivedDelivery = require('../models/ArchivedDelivery');
const ArchivedPayment = require('../models/ArchivedPayment');
const Ride = require('../models/Ride');
const Delivery = require('../models/Delivery');
const Payment = require('../models/Payment');
const { deepDiff } = require('../utils/deepDiff');

async function diffEntity(kind, id, { limit = 250 } = {}) {
  let archivedDoc = null; let liveDoc = null; let archivedIdField = null;
  if (kind === 'ride') { archivedDoc = await ArchivedRide.findOne({ rideId: id }).lean(); archivedIdField = 'rideId'; liveDoc = await Ride.findById(id).lean(); }
  else if (kind === 'delivery') { archivedDoc = await ArchivedDelivery.findOne({ deliveryId: id }).lean(); archivedIdField = 'deliveryId'; liveDoc = await Delivery.findById(id).lean(); }
  else if (kind === 'payment') { archivedDoc = await ArchivedPayment.findOne({ paymentId: id }).lean(); archivedIdField = 'paymentId'; liveDoc = await Payment.findById(id).lean(); }
  else throw new Error('unsupported_kind');
  if (!archivedDoc) return null;
  const snapshot = archivedDoc.data || {}; // unified snapshot payload
  const live = liveDoc ? (liveDoc.toObject ? liveDoc.toObject() : liveDoc) : null;
  const diffs = live ? deepDiff(snapshot, live, { limit }) : [];
  return {
    kind,
    id,
    archivedAt: archivedDoc.archivedAt,
    quarantined: !!archivedDoc.quarantined,
    integrityHash: archivedDoc.integrityHash,
    diffCount: diffs.length,
    diffs
  };
}

module.exports = { diffEntity };