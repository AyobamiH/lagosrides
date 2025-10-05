// Sequential offer cascade logic
// Orchestrates sending ride offers to ranked drivers one at a time with an expiry window.

const mongoose = require('mongoose');
const Ride = require('../models/Ride');
const Driver = require('../models/Driver');
const { setAvailable, setUnavailable } = require('./availability');
const { findNearbyDrivers } = require('./driverDiscovery');
const { rankDrivers } = require('./ranking');
const { emitRideRequestToDriver, emitRideStatusToRider, broadcastRideStatus } = require('../realtime/gateway');
const logger = require('./logger');
const metrics = require('./metrics');
const { recordOfferAcceptLatency, recordMatchLatency, recordOffersPerAssignment } = require('./metrics');
const { applyTransition, persistTransition } = require('./stateMachine');
const { domainEvents } = require('./events');
const { startSpan } = require('../observability/tracing');
// Distributed cascade ownership lock (best-effort). Uses Redis setNX if available; falls back to single-instance mode.
let redisClient = null; try { redisClient = require('./redisClient'); } catch (_) { /* optional */ }
const CASCADE_LOCK_TTL_SEC = parseInt(process.env.CASCADE_LOCK_TTL_SEC || '20', 10);
const fencingTokens = new Map(); // rideId -> token
function genToken() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }
async function acquireCascadeLock(rideId) {
  const token = genToken();
  if (!redisClient || !redisClient.setNX) { fencingTokens.set(rideId, token); return token; }
  try {
    const ok = await redisClient.setNX(`cascade_lock:${rideId}`, CASCADE_LOCK_TTL_SEC, token);
    if (ok) { fencingTokens.set(rideId, token); return token; }
    return null;
  } catch { fencingTokens.set(rideId, token); return token; }
}
async function refreshCascadeLock(rideId) {
  if (!redisClient || !redisClient.pexpire) return true;
  const token = fencingTokens.get(rideId);
  try {
    const current = await redisClient.getRaw(`cascade_lock:${rideId}`);
    if (current && token && current !== token) return false; // lost ownership
    await redisClient.pexpire(`cascade_lock:${rideId}`, CASCADE_LOCK_TTL_SEC * 1000);
    return true;
  } catch { return true; }
}
async function assertCascadeOwnership(rideId) {
  if (!redisClient || !redisClient.getRaw) return true;
  const token = fencingTokens.get(rideId);
  try {
    const current = await redisClient.getRaw(`cascade_lock:${rideId}`);
    if (current && token && current !== token) return false;
    return true;
  } catch { return true; }
}

// In-memory tracking of active cascades: rideId -> controller
const activeCascades = new Map();

const DEFAULT_OPTIONS = {
  searchRadiusKm: 5,
  maxDrivers: 12,
  offerExpiryMs: 15000,
  maxOffers: 6
};

// Lightweight min-heap style scheduler (binary heap) for expiries to scale beyond many setTimeouts
const expiryQueue = [];// entries: { at: number, rideId, driverId }
let expiryTimer = null;
function scheduleExpiryEntry(entry) {
  expiryQueue.push(entry);
  bubbleUp(expiryQueue.length - 1);
  resetExpiryTimer();
  metrics.offer_expiry_queue_size = expiryQueue.length;
}
function bubbleUp(i) {
  while (i > 0) {
    const p = Math.floor((i - 1)/2);
    if (expiryQueue[p].at <= expiryQueue[i].at) break;
    [expiryQueue[p], expiryQueue[i]] = [expiryQueue[i], expiryQueue[p]];
    i = p;
  }
}
function bubbleDown(i) {
  const n = expiryQueue.length;
  // eslint-disable-next-line no-constant-condition -- loop breaks internally once heap property restored
  while (true) {
    let l = 2*i+1, r = 2*i+2, m = i;
    if (l < n && expiryQueue[l].at < expiryQueue[m].at) m = l;
    if (r < n && expiryQueue[r].at < expiryQueue[m].at) m = r;
    if (m === i) break;
    [expiryQueue[m], expiryQueue[i]] = [expiryQueue[i], expiryQueue[m]];
    i = m;
  }
}
async function processExpiryQueue() {
  expiryTimer = null;
  const now = Date.now();
  // Process all due expiries; loop bounded by queue length snapshot
  while (expiryQueue.length && expiryQueue[0].at <= now) {
    const entry = expiryQueue[0];
    const last = expiryQueue.pop();
    if (expiryQueue.length) { expiryQueue[0] = last; bubbleDown(0); }
    // Process expiry
    const ctrl = activeCascades.get(entry.rideId);
    if (ctrl) await ctrl._expireDriver(entry.driverId);
  }
  resetExpiryTimer();
  metrics.offer_expiry_queue_size = expiryQueue.length;
}
function resetExpiryTimer() {
  if (expiryTimer) return;
  if (!expiryQueue.length) return;
  const delay = Math.max(0, expiryQueue[0].at - Date.now());
  expiryTimer = setTimeout(processExpiryQueue, delay);
  if (expiryTimer.unref) try { expiryTimer.unref(); } catch(_) {}
}

class OfferCascadeController {
  constructor({ ride, pickupPoint, productType, riderId, options, drivers, rid }) {
    this.ride = ride;
    this.pickupPoint = pickupPoint; // GeoJSON Point
    this.productType = productType;
    this.riderId = riderId;
    this.options = { ...DEFAULT_OPTIONS, ...(options || {}) };
    this.rid = rid;
  this.candidateQueue = [];
  this.injectedDrivers = drivers; // optional pre-fetched drivers list for testing
    this.currentTimer = null;
    this.stopped = false;
    this.startedAt = Date.now();
    if (!metrics.cascade_declines_total) metrics.cascade_declines_total = 0;
    if (!metrics.cascade_timeouts_total) metrics.cascade_timeouts_total = 0;
    if (!metrics.cascade_completed_total) metrics.cascade_completed_total = 0;
    if (!metrics.cascade_exhausted_total) metrics.cascade_exhausted_total = 0;
    if (!metrics.cascade_latency_ms) metrics.cascade_latency_ms = [];
  }

  async start() {
    // Discover and rank drivers
    const rideIdStr = this.ride._id.toString();
    const token = await acquireCascadeLock(rideIdStr);
    if (!token) {
      logger.warn('cascade_lock_contention', { rideId: rideIdStr, rid: this.rid });
      return; // another instance owns cascade
    }
  const drivers = this.injectedDrivers || await startSpan('ride.match.cascade', () => findNearbyDrivers(this.pickupPoint.coordinates, this.productType, this.options.searchRadiusKm, this.options.maxDrivers), { rideId: this.ride._id.toString() });
    if (!drivers || !drivers.length) {
      emitRideStatusToRider(this.riderId.toString(), { rideId: this.ride._id.toString(), status: 'searching', info: 'no_drivers_found_initially' });
      logger.info('cascade_no_drivers', { rideId: this.ride._id.toString(), rid: this.rid });
      return;
    }
    const ranked = rankDrivers({ drivers, pickupPoint: this.pickupPoint });
    // Mark candidates temporarily unavailable (optimistic hold)
    for (const r of ranked) {
      try { await setUnavailable(r.driver._id, 'cascade_candidate', { rid: this.ride._id.toString() }); } catch (_) {}
    }
    this.candidateQueue = ranked.map(r => ({ driver: r.driver, etaMinutes: r.etaMinutes, score: r.score }));
    await this.sendNextOffer();
  }

  async sendNextOffer() {
    if (this.stopped) return;
    // Keep lock alive if using distributed mode
    try {
      const ok = await refreshCascadeLock(this.ride._id.toString());
      if (ok === false) { logger.warn('cascade_lock_lost', { rideId: this.ride._id.toString(), rid: this.rid }); this.stop(); return; }
    } catch (_) {}
  if (this.ride.status === 'cancelled' || this.ride.status === 'expired') { this.stop(); return; }
  if (this.ride.status !== 'searching' && this.ride.status !== 'offer_pending') return;
    // Remove expired offers automatically before sending new one
    await this.ride.populate('offers.driver');
    const activePending = this.ride.offers.find(o => o.status === 'pending');
    if (activePending) return; // Wait for current pending to resolve
    if (!this.candidateQueue.length || this.ride.offers.length >= this.options.maxOffers) {
      // Exhausted candidates
      this.stop();
      emitRideStatusToRider(this.riderId.toString(), { rideId: this.ride._id.toString(), status: 'searching', info: 'exhausted_candidates' });
      metrics.cascade_exhausted_total++;
      try { this._recordLatency(); } catch(_) {}
      return;
    }
    const candidate = this.candidateQueue.shift();
  const expiresAt = new Date(Date.now() + this.options.offerExpiryMs);
    this.ride.offers.push({ driver: candidate.driver._id, expiresAt });
    if (this.ride.status === 'searching') {
      try { applyTransition(this.ride, 'offer_pending'); } catch (_) { /* ignore */ }
    }
    if (!this.ride.firstOfferAt) {
      this.ride.firstOfferAt = new Date();
      const delta = this.ride.firstOfferAt - this.ride.createdAt;
      try { recordMatchLatency(delta); } catch (_) {}
    }
    await this.ride.save();
  metrics.offers_sent++;
  logger.info('offer_sent', { rideId: this.ride._id.toString(), driverId: candidate.driver._id.toString(), expiresAt: expiresAt.toISOString(), rid: this.rid });
    domainEvents.emit('offer.send', { rideId: this.ride._id.toString(), driverId: candidate.driver._id.toString(), expiresAt: expiresAt.toISOString() });
    emitRideRequestToDriver(candidate.driver._id.toString(), {
      rideId: this.ride._id.toString(),
      pickup: this.pickupPoint.coordinates,
      fare: this.ride.fare,
      etaToPickup: candidate.etaMinutes,
      productType: this.productType,
      expiresAt: expiresAt.toISOString()
    });
    this.scheduleExpiry(candidate.driver._id, expiresAt);
  }

  scheduleExpiry(driverId, expiresAt) {
    scheduleExpiryEntry({ at: expiresAt.getTime(), rideId: this.ride._id.toString(), driverId: driverId.toString() });
  }

  async _expireDriver(driverId) {
    if (this.stopped) return;
    try {
      if (mongoose.connection.readyState !== 1) return;
  const ride = await Ride.findById(this.ride._id);
      if (!ride) return;
      const offer = ride.offers.find(o => o.driver.toString() === driverId.toString() && o.status === 'pending');
      if (!offer) return; // already responded
      startSpan('offer.expire', () => {} , { rideId: ride._id.toString(), driverId });
      offer.status = 'expired';
      metrics.offers_expired++;
      logger.info('offer_expired', { rideId: ride._id.toString(), driverId: driverId.toString(), rid: this.rid });
      domainEvents.emit('offer.expire', { rideId: ride._id.toString(), driverId });
      offer.respondedAt = new Date();
      await ride.save();
      await setAvailable(driverId, 'offer_expired');
      emitRideStatusToRider(ride.rider.toString(), { rideId: ride._id.toString(), status: 'offer_pending', info: 'offer_expired' });
      this.ride = ride;
      await this.sendNextOffer();
    } catch (e) { logger.error('offer_expire_error', { error: e.message }); }
  }

  async driverResponse({ driverId, accepted }) {
    if (this.stopped) return { ignored: true };
    // Re-fetch minimal ride doc to ensure current offers
  const ride = await Ride.findById(this.ride._id);
  if (!(await assertCascadeOwnership(this.ride._id.toString()))) { return { error: 'lock_lost' }; }
    if (!ride) return { error: 'ride_not_found' };
    const offer = ride.offers.find(o => o.driver.toString() === driverId.toString() && o.status === 'pending');
    if (!offer) return { error: 'no_pending_offer_for_driver' };
    if (accepted) {
      // Atomic claim: attempt only if ride still in offerable state and offer still pending
      const now = new Date();
      const res = await Ride.updateOne({
        _id: ride._id,
        status: { $in: ['searching','offer_pending'] },
        offers: { $elemMatch: { driver: driverId, status: 'pending' } }
      }, {
        $set: {
          driver: driverId,
          status: 'assigned',
          acceptedAt: now,
          'offers.$[theOffer].status': 'accepted',
          'offers.$[theOffer].respondedAt': now
        },
        $currentDate: { matchedAt: { $type: 'date' } }
      }, {
        arrayFilters: [ { 'theOffer.driver': driverId, 'theOffer.status': 'pending' } ]
      });
      if (res.modifiedCount === 0) {
        // Lost race: someone else assigned; refresh and return
        const latest = await Ride.findById(ride._id).lean();
        return { lostRace: true, currentStatus: latest?.status };
      }
      // Expire other pending offers in a follow-up update (best effort)
      try {
        await Ride.updateOne({ _id: ride._id }, { $set: { 'offers.$[p].status': 'expired', 'offers.$[p].respondedAt': now } }, { arrayFilters: [ { 'p.status': 'pending', 'p.driver': { $ne: driverId } } ] });
        // Increment expired counter approx (we don't know exact count cheaply here, optional improvement: compute pre-update count)
      } catch(_) {}
  metrics.offers_accepted++;
      metrics.rides_assigned = (metrics.rides_assigned||0) + 1;
      // Reload ride for metrics / broadcast context
      const updated = await Ride.findById(ride._id).lean();
      if (updated && updated.firstOfferAt && updated.acceptedAt) {
        try {
          const acceptedTs = new Date(updated.acceptedAt).getTime();
          const firstOfferTs = new Date(updated.firstOfferAt).getTime();
          if (!Number.isNaN(acceptedTs) && !Number.isNaN(firstOfferTs)) {
            recordOfferAcceptLatency(acceptedTs - firstOfferTs);
          }
        } catch(_) {}
        if (metrics.offers_per_assignment) {
          metrics.offers_per_assignment.push(updated.offers.length);
          if (metrics.offers_per_assignment.length > 500) metrics.offers_per_assignment.shift();
          try { recordOffersPerAssignment(updated.offers.length); } catch (_) {}
        }
      }
      this.stop();
      logger.info('offer_accepted_atomic', { rideId: ride._id.toString(), driverId: driverId.toString(), rid: this.rid });
      if (updated) {
        broadcastRideStatus(updated);
        domainEvents.emit('ride.assigned', { rideId: updated._id.toString(), driverId: driverId.toString(), riderId: updated.rider.toString() });
      }
      return { assigned: true };
    } else {
      // Decline (atomic single-offer update)
      const now = new Date();
      const res = await Ride.updateOne({ _id: ride._id, offers: { $elemMatch: { driver: driverId, status: 'pending' } } }, {
        $set: { 'offers.$[theOffer].status': 'declined', 'offers.$[theOffer].respondedAt': now }
      }, { arrayFilters: [ { 'theOffer.driver': driverId, 'theOffer.status': 'pending' } ] });
      if (res.modifiedCount === 0) return { stale: true };
      metrics.offers_declined++;
      await setAvailable(driverId, 'offer_declined');
      // Refresh local ride state and continue cascade
      this.ride = await Ride.findById(ride._id);
      if (this.currentTimer) { clearTimeout(this.currentTimer); this.currentTimer = null; }
      await this.sendNextOffer();
      return { declined: true };
    }
  }

  stop() {
    this.stopped = true;
    activeCascades.delete(this.ride._id.toString());
    if (metrics.active_cascades && metrics.active_cascades > 0) metrics.active_cascades--;
  }

  _recordLatency() {
    if (!this.startedAt) return;
    const dur = Date.now() - this.startedAt;
    const arr = metrics.cascade_latency_ms;
    arr.push(dur);
    if (arr.length > 500) arr.shift();
    if (!metrics.buckets_cascade_latency) metrics.buckets_cascade_latency = { lt1s:0, lt3s:0, lt10s:0, lt30s:0, gte30s:0 };
    if (dur < 1000) metrics.buckets_cascade_latency.lt1s++; else if (dur < 3000) metrics.buckets_cascade_latency.lt3s++; else if (dur < 10000) metrics.buckets_cascade_latency.lt10s++; else if (dur < 30000) metrics.buckets_cascade_latency.lt30s++; else metrics.buckets_cascade_latency.gte30s++;
  }
}

async function startOfferCascade({ ride, pickupPoint, productType, riderId, options, drivers, rid }) {
  const ctrl = new OfferCascadeController({ ride, pickupPoint, productType, riderId, options, drivers, rid });
  activeCascades.set(ride._id.toString(), ctrl);
  metrics.active_cascades = (metrics.active_cascades || 0) + 1;
  await ctrl.start();
  return ctrl;
}

function getCascade(rideId) { return activeCascades.get(rideId.toString()); }
function activeCascadeCount() { return activeCascades.size; }
function listActiveCascadesSummary(max=100) {
  const out = [];
  for (const [rideId, ctrl] of activeCascades.entries()) {
    out.push({ rideId, startedAt: ctrl.startedAt, offerCount: ctrl.ride?.offers?.length||0, queue: ctrl.candidateQueue.length, productType: ctrl.productType });
    if (out.length >= max) break;
  }
  return out;
}

function stopAllCascades() {
  for (const [, ctrl] of activeCascades.entries()) {
    try { ctrl.stop(); } catch (_) { /* ignore */ }
  }
}

module.exports = { startOfferCascade, getCascade, stopAllCascades, OfferCascadeController, DEFAULT_OPTIONS, activeCascadeCount, listActiveCascadesSummary };
