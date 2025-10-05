// Delivery cascade matching service (reuses ride offer cascade logic)
const Delivery = require('../models/Delivery');
const Driver = require('../models/Driver');
const { getSurgeMultiplier } = require('./surge');
const { domainEvents } = require('./events');
const { estimateRoute } = require('./routing');
const { calculateFare } = require('./pricing');
const metrics = require('./metrics');

// Simplified in-memory cascades similar to ride offerCascade pattern
const activeDeliveryCascades = new Map(); // deliveryId -> cascade obj

// Metrics helper (avoid dynamic require after Jest teardown)
function incMetric(name) {
  try { metrics[name] = (metrics[name] || 0) + 1; } catch(_) {}
}

function startDeliveryCascade({ delivery, options }) {
  // options: { searchRadiusKm, maxDrivers, offerExpiryMs }
  const cfg = Object.assign({ searchRadiusKm: 5, maxDrivers: 10, offerExpiryMs: 15000 }, options||{});
  const state = {
    id: delivery._id.toString(),
    cfg,
    driversOffered: new Set(),
    acceptedDriver: null,
    timer: null,
    stopped: false,
    rounds: 0,
    maxRounds: cfg.maxRounds || 3
  };
  async function selectDrivers() {
    const pickup = delivery.pickup;
    let productType = 'standard';
    // Map package type to a productType heuristic (future: config driven)
    if (delivery.packageType === 'large' || delivery.packageType === 'fragile') productType = 'van';
    let discovered = [];
    try {
      const { findNearbyDrivers } = require('./driverDiscovery');
      discovered = await findNearbyDrivers(pickup.coordinates, productType, cfg.searchRadiusKm, cfg.maxDrivers);
      if (discovered && discovered.length) {
        metrics.delivery_geo_discovery_total = (metrics.delivery_geo_discovery_total||0)+1;
      }
    } catch(_) { /* fall back below */ }
    if (!discovered || !discovered.length) {
      // Fallback to naive query if geo index returns nothing (keeps previous behavior for sparse test data)
      const drivers = await Driver.find({ isAvailable: true }).limit(cfg.maxDrivers).lean();
      return drivers.map(d => d._id.toString());
    }
    // Rank for fairness/quality similar to ride cascade, but we only need ordered IDs
    try {
      const { rankDrivers } = require('./ranking');
      const ranked = rankDrivers({ drivers: discovered, pickupPoint: pickup });
      return ranked.map(r => r.driver._id.toString());
    } catch(_) {
      return discovered.map(d => d._id.toString());
    }
  }
  async function fanOutOffers() {
    if (state.stopped) return;
    if (state.rounds >= state.maxRounds) { stop(); incMetric('delivery_cascade_exhausted_total'); return; }
    state.rounds += 1;
    const driverIds = await selectDrivers();
    for (const id of driverIds) {
      if (state.driversOffered.has(id)) continue;
      state.driversOffered.add(id);
      // emit synthetic offer event; a real implementation would push via websockets/notifications
      try { domainEvents.emit('delivery.offer.sent', { deliveryId: state.id, driverId: id }); } catch(_) {}
    }
    // set expiry
    state.timer = setTimeout(() => {
      if (!state.acceptedDriver && !state.stopped) {
        incMetric('delivery_cascade_round_timeout_total');
        try { domainEvents.emit('delivery.matching.expired', { deliveryId: state.id, round: state.rounds }); } catch(_) {}
        // Retry another round if capacity
        if (state.rounds < state.maxRounds) {
          fanOutOffers().catch(()=>{});
        } else {
          stop();
        }
      }
    }, cfg.offerExpiryMs).unref?.();
  }
  async function driverResponse({ driverId, accepted, decline }) {
    if (state.stopped) return { error: 'stopped' };
    if (!state.driversOffered.has(driverId)) return { error: 'not_offered' };
    if (state.acceptedDriver) return { error: 'already_assigned' };
    if (decline) {
      incMetric('delivery_offer_declined_total');
      try { domainEvents.emit('delivery.offer.declined', { deliveryId: state.id, driverId }); } catch(_) {}
      return { declined: true };
    }
    if (accepted) {
      // Atomic claim: only move to assigned if still matching and no assignedDriver
      const now = new Date();
      const res = await Delivery.updateOne({ _id: delivery._id, status: 'matching', assignedDriver: { $exists: false } }, { $set: { status: 'assigned', assignedDriver: driverId, matchedAt: now } });
      if (res.modifiedCount === 0) {
        // lost race
        const cur = await Delivery.findById(delivery._id).lean();
        return { lostRace: true, currentStatus: cur?.status, assignedDriver: cur?.assignedDriver?.toString() };
      }
      state.acceptedDriver = driverId;
      try { domainEvents.emit('delivery.assigned', { deliveryId: state.id, driverId }); } catch(_) {}
      metrics.deliveries_assigned_total = (metrics.deliveries_assigned_total||0)+1;
      stop();
      return { assigned: true };
    }
    return { declined: true };
  }
  function stop() {
    state.stopped = true;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    activeDeliveryCascades.delete(state.id);
  }
  activeDeliveryCascades.set(state.id, { driverResponse, stop, state });
  fanOutOffers().catch(()=>{});
  return state.id;
}

function getDeliveryCascade(id) { return activeDeliveryCascades.get(id); }

function stopAllDeliveryCascades() {
  for (const entry of activeDeliveryCascades.values()) {
    try { entry.stop(); } catch(_) {}
  }
}

module.exports = { startDeliveryCascade, getDeliveryCascade, stopAllDeliveryCascades };
