// Central ride state machine logic
// Defines allowed transitions and applies timestamps.

const ALLOWED = {
  requested: ['searching','cancelled'], // initial creation -> searching (start cascade) or immediate cancellation
  searching: ['offer_pending','cancelled','expired'],
  offer_pending: ['assigned','cancelled','expired','searching'], // allow explicit decline/expiry -> searching for rematch
  // Allow a controlled rollback to 'searching' if an assigned driver explicitly declines before en_route_to_pickup.
  // This supports rematching logic without redefining a new ride document.
  assigned: ['en_route_to_pickup','cancelled','expired','searching'],
  en_route_to_pickup: ['arrived_pickup','cancelled'],
  arrived_pickup: ['on_trip','cancelled'],
  on_trip: ['completed','cancelled'],
  completed: [],
  cancelled: [],
  expired: []
};

function canTransition(from, to) {
  return ALLOWED[from]?.includes(to);
}

function applyTransition(ride, to, { actor = 'system', note } = {}) {
  if (!canTransition(ride.status, to)) {
    throw new Error(`Invalid transition ${ride.status} -> ${to}`);
  }
  const from = ride.status;
  ride.status = to;
  const now = new Date();
  switch (to) {
    case 'offer_pending': break;
  case 'assigned': ride.matchedAt = now; ride.acceptedAt = now; break;
  case 'en_route_to_pickup': break; // already set at assigned
    case 'arrived_pickup': ride.pickupArrivalAt = now; break;
    case 'on_trip': ride.tripStartAt = now; break;
    case 'completed': ride.completedAt = now; break;
    case 'cancelled': if (!ride.cancellation) ride.cancellation = {}; break;
  }
  try {
    ride.audit.push({ from, to, at: now, actor, note });
  } catch (_) { /* ignore audit issues */ }
  return ride;
}

async function persistTransition(rideModel, rideDoc, to, { actor='system', note } = {}) {
  const from = rideDoc.status;
  if (!canTransition(from, to)) throw new Error(`Invalid transition ${from} -> ${to}`);
  const originalVersion = rideDoc.__v;
  // Prepare mutation fields replicating applyTransition logic
  const now = new Date();
  const set = { status: to };
  if (to === 'assigned') { set.matchedAt = now; set.acceptedAt = now; }
  if (to === 'arrived_pickup') set.pickupArrivalAt = now;
  if (to === 'on_trip') set.tripStartAt = now;
  if (to === 'completed') set.completedAt = now;
  if (to === 'cancelled' && !rideDoc.cancellation) set.cancellation = {}; // place holder
  const auditEntry = { from, to, at: now, actor, note };
  const res = await rideModel.updateOne({ _id: rideDoc._id, __v: originalVersion, status: from }, {
    $set: set,
    $inc: { __v: 1 },
    $push: { audit: auditEntry }
  });
  if (res.modifiedCount === 0) {
    const fresh = await rideModel.findById(rideDoc._id).lean();
    return { conflict: true, currentStatus: fresh?.status };
  }
  // Mirror change on in-memory instance if caller will reuse it.
  try { applyTransition(rideDoc, to, { actor, note }); } catch(_) {}
  return { ok: true };
}

module.exports = { canTransition, applyTransition, persistTransition, ALLOWED };
