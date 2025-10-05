// Unified Ride Creation with Offer Cascade
// Replaces legacy immediate-assignment flow. Uses authenticated rider (JWT) and starts offer cascade asynchronously.
const Ride = require('../models/Ride');
const User = require('../models/User');
const logger = require('../services/logger');
const { estimateRoute } = require('../services/routing');
const { calculateFare } = require('../services/pricing');
const { getSurgeMultiplier } = require('../services/surge');
const rideQueue = require('../services/queue');
const { startOfferCascade } = require('../services/offerCascade');

const { httpError } = require('../services/errors');

exports.createRideRequest = async (req, res, next) => {
  /* Expected body:
     { pickup: { lat, lng }, dropoff: { lat, lng }, productType, paymentMethod }
     user inferred from req.user.sub (auth middleware required)
  */
  try {
  const { pickup, dropoff, productType = 'standard', paymentMethod, quotePayload, quoteSignature, quoteId: legacyQuoteId } = req.body;
    if (Object.prototype.hasOwnProperty.call(req.body, 'fare')) {
      throw httpError('validation_failed', [{ field: 'fare', msg: 'client_supplied_not_allowed' }]);
    }
    const userId = req.user?.sub || req.body.userId; // fallback for backward compatibility

  if (!pickup || !dropoff) throw httpError('validation_failed', [{ field: 'pickup|dropoff', msg: 'required' }]);
  if (!userId) throw httpError('unauthorized');

    const user = await User.findById(userId);
  if (!user) throw httpError('not_found');

    const pickupPoint = { type: 'Point', coordinates: [pickup.lng, pickup.lat] };
    const dropoffPoint = { type: 'Point', coordinates: [dropoff.lng, dropoff.lat] };

  let route, surgeMultiplier, fare, pricingComponents, quoteId;
    const STATELESS_ONLY_ENV = process.env.PRICING_STATELESS_ONLY === 'true';
    if (STATELESS_ONLY_ENV && legacyQuoteId && !(quotePayload && quoteSignature)) {
  throw httpError('stateless_required_missing_payload');
    }
    if (quotePayload && quoteSignature) {
  const { markQuoteApplied, markQuoteMismatch, signQuotePayload, verifyQuoteSignature, STATELESS_ONLY, usedNonces, consumeNonce, recordNonceReplay } = require('../services/quote');
      const metrics = require('../services/metrics');
      // Stateless verification path expects payload + signature OR falls back to legacy lookup.
      let qData = null;
        // Reconstruct record shape used for signing
        const record = {
          quoteId: quotePayload.quoteId || legacyQuoteId,
          expiresAt: quotePayload.expiresAt,
          pickup: { type:'Point', coordinates:[quotePayload.pickup.lng, quotePayload.pickup.lat] },
          dropoff: { type:'Point', coordinates:[quotePayload.dropoff.lng, quotePayload.dropoff.lat] },
          productType: quotePayload.productType || productType,
          components: quotePayload.components,
          total: quotePayload.total,
          version: quotePayload.version || 1,
          nonce: quotePayload.nonce
        };
        quoteId = record.quoteId;
  if (record.expiresAt && record.expiresAt < Date.now()) throw httpError('expired_quote');
  if (!verifyQuoteSignature(record, quoteSignature)) { markQuoteMismatch(); throw httpError('invalid_quote_signature'); }
        if (record.nonce) {
          // If already seen locally, fast-fail without Redis round trip
          if (usedNonces.has(record.nonce)) { recordNonceReplay(); throw httpError('quote_replay_detected'); }
          const consumed = await consumeNonce(record.nonce);
          if (!consumed) { recordNonceReplay(); throw httpError('quote_replay_detected'); }
        }
        // Geometry/product mismatch check AFTER signature success (prevents leaking signature oracle)
        const geomMismatch = record.pickup.coordinates[0] !== pickup.lng || record.pickup.coordinates[1] !== pickup.lat || record.dropoff.coordinates[0] !== dropoff.lng || record.dropoff.coordinates[1] !== dropoff.lat || record.productType !== productType;
        if (geomMismatch) {
          markQuoteMismatch();
          throw httpError('quote_mismatch');
        }
        // Geometry/product already matched because we used current pickup/dropoff/productType in record.
        qData = record;
      if (!qData && (process.env.PRICING_STATELESS_ONLY === 'true' || STATELESS_ONLY)) {
  throw httpError('invalid_quote_payload');
      }
      route = { distanceKm: qData.components.distanceKm, etaMinutes: qData.components.etaMinutes };
      surgeMultiplier = qData.components.surgeMultiplier;
      fare = qData.total;
      pricingComponents = qData.components;
      var signature = qData.signature || quoteSignature; // may be undefined
      if (qData.expiresAt) {
        try {
          const ageMs = Math.max(0, Date.now() - (qData.expiresAt - parseInt(process.env.PRICING_QUOTE_TTL_MS || '120000',10)));
          if (metrics.recordQuoteAge) metrics.recordQuoteAge(ageMs);
        } catch { /* ignore metric error */ }
      }
      // Record nonce age (time since issuance) if present and tracked locally
      try {
        if (quotePayload?.nonce) {
          if (usedNonces && usedNonces instanceof Map && usedNonces.has(quotePayload.nonce)) {
            const issuedAt = usedNonces.get(quotePayload.nonce);
            const ageMsNonce = Date.now() - issuedAt;
            if (metrics.recordQuoteNonceAge) metrics.recordQuoteNonceAge(ageMsNonce);
          }
        }
      } catch { /* swallow metric errors */ }
      markQuoteApplied(quoteId);
      markQuoteApplied(quoteId);
    } else {
      route = estimateRoute(pickupPoint, dropoffPoint);
      surgeMultiplier = getSurgeMultiplier(pickupPoint);
      fare = calculateFare({ distanceKm: route.distanceKm, etaMinutes: route.etaMinutes, productType, surgeMultiplier });
      pricingComponents = null; // can compute breakdown later if needed
    }

    if (paymentMethod && paymentMethod !== 'cash') {
      const hasCard = (user.paymentMethods || []).length > 0;
      if (!hasCard) {
        throw httpError('payment_method_required');
      }
    }

    const ride = new Ride({
      rider: user._id,
      pickup: pickupPoint,
      dropoff: dropoffPoint,
      productType,
      fare,
      eta: route.etaMinutes,
      status: 'searching',
      cascadeConfig: {
        offerExpiryMs: parseInt(process.env.DEFAULT_OFFER_EXPIRY_MS || '15000', 10),
        maxOffers: parseInt(process.env.DEFAULT_MAX_OFFERS || '6', 10),
        searchRadiusKm: parseInt(process.env.DEFAULT_SEARCH_RADIUS_KM || '5', 10),
        maxDrivers: parseInt(process.env.DEFAULT_MAX_DRIVERS || '12', 10)
      },
      pricing: pricingComponents ? {
        version: 1,
        quoteId,
        components: pricingComponents,
        quotedFare: fare,
        signature
      } : undefined
    });
  await ride.save();
  try { require('../services/auditLogger').audit({ actorType:'rider', actorId:user._id.toString(), action:'ride_created', entityType:'ride', entityId:ride._id.toString(), meta:{ fare, eta: route.etaMinutes } }); } catch(_) {}
  logger.info('ride_created', { rideId: ride._id.toString(), riderId: user._id.toString(), fare, eta: route.etaMinutes, rid: req.requestId });

    const queueId = rideQueue.enqueue({ rideId: ride._id, pickup: pickupPoint, productType });

    // Start offer cascade asynchronously; do not block response
    (async () => {
  try { await startOfferCascade({ ride, pickupPoint, productType, riderId: user._id, rid: req.requestId, options: ride.cascadeConfig, drivers: null }); logger.info('offer_cascade_started', { rideId: ride._id.toString(), rid: req.requestId }); }
  catch (err) { logger.error('offer_cascade_start_error', { rideId: ride._id.toString(), error: err.message, rid: req.requestId }); }
    })();

  // Enrich response with surge context & basic fare breakdown
  let surgeVersion = 0; let surgeMultiplierPublic = surgeMultiplier;
  try { const surgeV = require('../services/surgeVersioned'); surgeVersion = surgeV.currentVersion(); } catch(_) {}
  const breakdown = pricingComponents ? {
    baseFare: pricingComponents.baseFare,
    distanceComponent: pricingComponents.distanceComponent,
    timeComponent: pricingComponents.timeComponent,
    surgeMultiplier: pricingComponents.surgeMultiplier,
    surgeVersion,
    total: fare
  } : {
    surgeMultiplier: surgeMultiplierPublic,
    surgeVersion,
    total: fare
  };
  return res.status(201).json({ rideId: ride._id, fare, etaMinutes: route.etaMinutes, status: ride.status, queueId, quoteApplied: !!quoteId, surgeMultiplier: breakdown.surgeMultiplier, surgeVersion: breakdown.surgeVersion, fareBreakdown: breakdown });
  } catch (err) {
  logger.error('ride_create_error', { error: err.message, stack: err.stack, rid: req.requestId, code: err.code });
    return next(err);
  }
};