// Driver Controller (standardized errors & tracing optional)
const redis = require('../services/redisClient');
const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
const { normalizePhone } = require('../services/normalization');
const { hashPassword, verifyPassword, signToken } = require('../middleware/auth');
const { setAvailable } = require('../services/availability');
const metrics = require('../services/metrics');
const { driverSignupSchema, driverKycSchema, validateJoi } = require('../services/schemas');
const { execWithBreaker } = require('../services/circuitBreaker');
const { httpError } = require('../services/errors');
let startSpan = (..._args) => ({ end(){}, recordException(_e){} });
try { ({ startSpan } = require('../services/tracing')); } catch(_) {}

function emitEvent(name, payload) {
  try {
    const { emitDomainEvent } = require('../services/events');
    if (emitDomainEvent) return emitDomainEvent(name, payload);
  } catch(_) {}
  try { process.emit && process.emit(name, payload); } catch(_) {}
}

exports.updateLocation = async (req, res, next) => {
  const span = startSpan('driver.updateLocation'); if (!span.recordException) span.recordException = () => {};
  try {
    // Coerce to numbers to tolerate stringified inputs from various clients
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const { heading, timestamp, status, vehicle_type } = req.body || {};
    const driverId = req.user.sub || req.user.id;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw httpError('validation_failed', [{ field:'lat/lng', msg:'required_number' }]);
    const key = 'drivers:locations';
  await execWithBreaker('redis_geo', () => redis.geoAdd(key, { longitude: lng, latitude: lat, member: driverId }));
    await execWithBreaker('redis_hash', () => redis.hSet(`driver:${driverId}`, { heading, timestamp: timestamp || Date.now(), status: status || 'unknown', vehicle_type }));
    // Persist lightweight location to Mongo as well (enables Mongo geospatial fallback when Redis is unavailable)
    try {
      await Driver.updateOne(
        { _id: driverId },
  { $set: { location: { type: 'Point', coordinates: [lng, lat] }, lastActiveAt: new Date() } },
        { strict: false }
      ).exec();
    } catch(_) { /* best-effort; don't fail the request */ }
    // If driver has an active ride, forward realtime position to rider over socket
    try {
      const active = await Ride.findOne({ driver: driverId, status: { $in: ['assigned','en_route_to_pickup','arrived_pickup','on_trip'] } }).select('_id rider').lean();
      if (active && active.rider) {
        try {
          const { emitDriverPositionToRider } = require('../realtime/gateway');
          emitDriverPositionToRider(active.rider.toString(), { rideId: active._id.toString(), driverId: String(driverId), lat, lng, heading, ts: timestamp || Date.now() });
          metrics.driver_position_events_out_total = (metrics.driver_position_events_out_total||0)+1;
        } catch (_) { /* gateway not initialized in some test contexts */ }
      }
    } catch (_) { /* ignore errors to not impact HTTP path */ }
    return res.json({ updated: true });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.signup = async (req, res, next) => {
  const span = startSpan('driver.signup'); if (!span.recordException) span.recordException = () => {};
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) throw httpError('validation_failed', [{ field:'phone', msg:'invalid_phone_format' }]);
    const { error, value } = validateJoi(driverSignupSchema, body);
    if (error) throw httpError('validation_failed', error);
    if (!req.body.password || req.body.password.length < 8) throw httpError('validation_failed', [{ field:'password', msg:'min_length_8' }]);
    const existing = await Driver.findOne({ phone: body.phone });
    if (existing) throw httpError('bad_request', [{ field:'phone', msg:'conflict' }]);
    const passwordHash = await hashPassword(req.body.password);
    const driver = await Driver.create({ ...value, passwordHash, isAvailable:true, location:{ type:'Point', coordinates:[0,0] }, onboardingAt: new Date() });
    await setAvailable(driver._id, 'signup');
    const accessToken = signToken({ sub: driver._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] });
    metrics.driver_onboard_started_total = (metrics.driver_onboard_started_total||0)+1;
    emitEvent('driver.onboard.started', { driverId: driver._id.toString(), phone: driver.phone });
    return res.status(201).json({ accessToken, driverId: driver._id });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.login = async (req, res, next) => {
  const span = startSpan('driver.login'); if (!span.recordException) span.recordException = () => {};
  try {
    const phone = normalizePhone(req.body.phone);
    if (!phone) throw httpError('validation_failed', [{ field:'phone', msg:'invalid_phone_format' }]);
    const driver = await Driver.findOne({ phone });
    if (!driver || !driver.passwordHash) throw httpError('unauthorized');
    const ok = await verifyPassword(req.body.password || '', driver.passwordHash);
    if (!ok) throw httpError('unauthorized');
    const accessToken = signToken({ sub: driver._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] });
    return res.json({ accessToken, driverId: driver._id });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.onboardKyc = async (req, res, next) => {
  const span = startSpan('driver.onboardKyc.submit'); if (!span.recordException) span.recordException = () => {};
  try {
    const driver = await Driver.findById(req.user.sub);
    if (!driver) throw httpError('not_found');
    if (req.body.documents) {
      const { error, value } = validateJoi(driverKycSchema, { documents: req.body.documents });
      if (error) throw httpError('validation_failed', error);
      // @ts-ignore - tolerate DocumentArray typing mismatch in JS runtime assignment
      driver.documents = (driver.documents||[]).concat(value.documents.map(d => ({ ...d, verified: false })));
    }
    const requireApproval = /^true$/i.test(process.env.KYC_REQUIRE_APPROVAL || 'false');
    if (requireApproval) {
      driver.kycStatus = 'pending';
      await driver.save();
      emitEvent('driver.kyc.submitted', { driverId: driver._id.toString(), docs: (req.body.documents||[]).length });
      metrics.driver_kyc_submitted_total = (metrics.driver_kyc_submitted_total||0)+1;
      return res.json({ kycStatus: driver.kycStatus, documents: driver.documents });
    } else {
      driver.kycStatus = 'approved';
      driver.verifiedAt = new Date();
      if (driver.documents && driver.documents.length) {
        // @ts-ignore - tolerate DocumentArray typing mismatch in JS runtime assignment
        driver.documents = driver.documents.map(d => ({ ...d, verified: true }));
      }
      await driver.save();
      metrics.driver_onboard_approved_total = (metrics.driver_onboard_approved_total||0)+1;
      metrics.driver_kyc_submitted_total = (metrics.driver_kyc_submitted_total||0)+1;
      emitEvent('driver.onboard.approved', { driverId: driver._id.toString(), auto: true });
      return res.json({ kycStatus: driver.kycStatus, verifiedAt: driver.verifiedAt });
    }
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.approveKyc = async (req, res, next) => {
  const span = startSpan('driver.onboardKyc.approve'); if (!span.recordException) span.recordException = () => {};
  try {
    const { driverId } = req.body || {};
    if (!driverId) throw httpError('validation_failed', [{ field:'driverId', msg:'required' }]);
    const driver = await Driver.findById(driverId);
    if (!driver) throw httpError('not_found');
    if (driver.kycStatus === 'approved') return res.json({ kycStatus: driver.kycStatus, verifiedAt: driver.verifiedAt });
    driver.kycStatus = 'approved';
    driver.verifiedAt = new Date();
    if (driver.documents && driver.documents.length) {
      // @ts-ignore - tolerate DocumentArray typing mismatch in JS runtime assignment
      driver.documents = driver.documents.map(d => ({ ...d.toObject?.() || d, verified: true }));
    }
    await driver.save();
    metrics.driver_onboard_approved_total = (metrics.driver_onboard_approved_total||0)+1;
    metrics.driver_kyc_approved_manual_total = (metrics.driver_kyc_approved_manual_total||0)+1;
    emitEvent('driver.onboard.approved', { driverId: driver._id.toString() });
    return res.json({ kycStatus: driver.kycStatus, verifiedAt: driver.verifiedAt });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.availability = async (_req, res, next) => {
  const span = startSpan('driver.availability'); if (!span.recordException) span.recordException = () => {};
  try {
    const total = await Driver.countDocuments({});
    const available = await Driver.countDocuments({ isAvailable:true });
    const busy = await Driver.countDocuments({ isAvailable:false });
    return res.json({ total, available, busy });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

// Driver self-service availability toggle
exports.setAvailabilitySelf = async (req, res, next) => {
  const span = startSpan('driver.availability.set'); if (!span.recordException) span.recordException = () => {};
  try {
    const driverId = req.user?.sub || req.user?.id;
    if (!driverId) throw httpError('unauthorized');
    const target = req.body?.available;
    if (typeof target !== 'boolean') throw httpError('validation_failed', [{ field:'available', msg:'required_boolean' }]);
    const before = await Driver.findById(driverId).select('isAvailable');
    if (!before) throw httpError('not_found');
    if (before.isAvailable === target) {
      return res.json({ ok: true, isAvailable: before.isAvailable, unchanged: true });
    }
    // Guardrails: prevent going offline while an active ride or pending offer exists
    if (target === false) {
      const activeStatuses = ['assigned','en_route_to_pickup','arrived_pickup','on_trip'];
      const hasActiveRide = await Ride.exists({ driver: driverId, status: { $in: activeStatuses } });
      if (hasActiveRide) {
        return res.status(409).json({ error: 'invalid_state', reason: 'active_ride' });
      }
      const hasPendingOffer = await Ride.exists({ status: 'offer_pending', offers: { $elemMatch: { driver: driverId, status: 'pending' } } });
      if (hasPendingOffer) {
        return res.status(409).json({ error: 'invalid_state', reason: 'pending_offer' });
      }
    }
    const { setUnavailable, setAvailable } = require('../services/availability');
    if (target) await setAvailable(driverId, 'self_toggle', { rid: req.headers['x-correlation-id'] });
    else await setUnavailable(driverId, 'self_toggle', { rid: req.headers['x-correlation-id'] });
    // Observability counters and audit log
    try {
      metrics.driver_availability_transitions_total = (metrics.driver_availability_transitions_total||0)+1;
      if (target) metrics.driver_availability_online_total = (metrics.driver_availability_online_total||0)+1;
      else metrics.driver_availability_offline_total = (metrics.driver_availability_offline_total||0)+1;
    } catch(_) {}
    try { req.log?.info({ driverId, from: before.isAvailable, to: target }, 'driver_availability_changed'); } catch(_) {}
    // Emit domain event for internal realtime consumers
    try { emitEvent('driver.availability.changed', { driverId: driverId.toString(), available: target, at: Date.now() }); } catch(_) {}
    try {
      const metrics = require('../services/metrics');
      metrics.driver_availability_self_toggles_total = (metrics.driver_availability_self_toggles_total||0)+1;
    } catch(_) {}
    return res.json({ ok: true, isAvailable: target });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.manualAssign = async (req, res, next) => {
  const span = startSpan('driver.manualAssign'); if (!span.recordException) span.recordException = () => {};
  try {
    const { rideId, driverId } = req.body;
    if (!driverId) throw httpError('validation_failed', [{ field:'driverId', msg:'required' }]);
    if (!rideId) throw httpError('validation_failed', [{ field:'rideId', msg:'required' }]);
    const eligibleStatuses = ['searching','offer_pending'];
    const now = new Date();
    const atomic = await Ride.findOneAndUpdate(
      { _id: rideId, status: { $in: eligibleStatuses }, driver: { $exists: false } },
      { $set: { status: 'assigned', matchedAt: now, acceptedAt: now, driver: driverId }, $push: { audit: { from: 'searching', to: 'assigned', at: now, actor: 'internal', note: 'manual_assign' } } },
      { new: true }
    );
    if (!atomic) {
      const current = await Ride.findById(rideId).lean();
      if (!current) throw httpError('ride_not_found');
      if (current.driver && current.driver.toString() !== driverId) throw httpError('invalid_state', [{ field:'ride', msg:'concurrent_update' }]);
      throw httpError('invalid_state', [{ field:'ride', msg:'concurrent_update' }]);
    }
    metrics.ride_manual_assign_total = (metrics.ride_manual_assign_total||0)+1;
    emitEvent('ride.manual_assigned', { rideId: atomic._id.toString(), driverId });
    return res.json({ rideId: atomic._id, status: 'assigned', driver: driverId });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};

exports.me = async (req, res, next) => {
  const span = startSpan('driver.me'); if (!span.recordException) span.recordException = () => {};
  try {
    const driver = await Driver.findById(req.user.sub).select('-passwordHash');
    if (!driver) throw httpError('not_found');
    return res.json({ driver });
  } catch (e) { span.recordException(e); return next(e); } finally { span.end(); }
};
