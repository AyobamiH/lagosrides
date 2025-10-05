// In-memory pricing quote store (Phase 2 implementation)
// For production: move to Redis with TTL and possibly HMAC sign quotes instead of storing.
const { estimateRoute } = require('./routing');
const { calculateFare } = require('./pricing');
const { getSurgeMultiplier } = require('./surge');
const crypto = require('crypto');

const QUOTE_TTL_MS = parseInt(process.env.PRICING_QUOTE_TTL_MS || '120000', 10); // 2 minutes default
const STATELESS_ONLY = process.env.PRICING_STATELESS_ONLY === 'true';
// Signature rotation: accept current secret + optional previous secret
const CURRENT_SECRET = process.env.PRICING_QUOTE_HMAC_SECRET;
const PREV_SECRET = process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET; // optional
// Basic nonce cache to mitigate replay within TTL.
// Multi-instance path: use Redis setNX with TTL; fallback: process-global Map (nonce -> issuedAt) so multiple app module reloads share nonce state in tests.
const usedNonces = (global.__QUOTE_GLOBAL_NONCES = global.__QUOTE_GLOBAL_NONCES || new Map());
async function consumeNonce(nonce) {
  if (!nonce) return false;
  if (redis && redis.status().ready && typeof redis.setNX === 'function') {
    try {
      const ttlSec = Math.ceil(QUOTE_TTL_MS / 1000);
      const ok = await redis.setNX(`quote_nonce:${nonce}`, ttlSec);
      return ok; // true if first time, false if already present
    } catch { /* fallback to memory below */ }
  }
  if (usedNonces.has(nonce)) return false; // already consumed => replay
  usedNonces.set(nonce, Date.now());
  setTimeout(()=>usedNonces.delete(nonce), QUOTE_TTL_MS).unref?.();
  return true;
}
// Stateless signed quotes strategy:
// We still optionally cache in memory/Redis for metrics (active gauge) and idempotent retries, but verification does not require lookup.
const quotes = new Map(); // in-memory fallback: quoteId -> record (optional)
const metrics = require('./metrics');
let redis = null;
try { redis = require('./redisClient'); } catch (_) { /* optional */ }
// Pricing versioning: allow coordinated bump when pricing inputs/formula change.
// Source of truth: ENV PRICING_VERSION, fallback 1. Can be extended to a migrations registry.
let versionCounter = parseInt(process.env.PRICING_VERSION || '1', 10);
function currentPricingVersion() { return versionCounter; }
function bumpPricingVersion(newVersion) {
  if (typeof newVersion === 'number' && newVersion > versionCounter) {
    versionCounter = newVersion;
  }
}

function sweep() {
  // Only sweep in-memory fallback map; Redis handles TTL expirations internally
  const now = Date.now();
  let expired = 0;
  for (const [k, v] of quotes.entries()) { if (v.expiresAt <= now) { quotes.delete(k); expired++; } }
  if (expired) { metrics.quotes_expired_total += expired; metrics.quotes_active = quotes.size; }
}
const { register } = require('./intervalRegistry');
const sweepHandle = setInterval(sweep, 30000); sweepHandle.unref?.(); register(sweepHandle);

function computeComponents({ pickupPoint, dropoffPoint, productType }) {
  const route = estimateRoute(pickupPoint, dropoffPoint);
  const surgeMultiplier = getSurgeMultiplier(pickupPoint);
  const base = productType === 'premium' ? 400 : 150;
  const perKm = productType === 'premium' ? 80 : 40;
  const perMin = productType === 'premium' ? 10 : 5;
  const distanceComponent = Math.round(route.distanceKm * perKm);
  const timeComponent = Math.round(route.etaMinutes * perMin);
  const subtotal = base + distanceComponent + timeComponent;
  const surged = Math.round(subtotal * surgeMultiplier);
  const minFare = 200;
  const total = Math.max(minFare, surged);
  return {
    base,
    perKm,
    perMin,
    distanceKm: route.distanceKm,
    etaMinutes: route.etaMinutes,
    distanceComponent,
    timeComponent,
    surgeMultiplier,
    subtotal,
    minFareFloorApplied: total > surged, // actually indicates if floor bumped it
    total
  };
}

function buildSignBase(payload) {
  return JSON.stringify({
    quoteId: payload.quoteId,
    expiresAt: payload.expiresAt,
    pickup: payload.pickup.coordinates,
    dropoff: payload.dropoff.coordinates,
    productType: payload.productType,
    version: payload.version,
    total: payload.total,
    distanceKm: payload.components.distanceKm,
    etaMinutes: payload.components.etaMinutes,
    surgeMultiplier: payload.components.surgeMultiplier,
    nonce: payload.nonce
  });
}
function signWith(secret, base) {
  const h = crypto.createHmac('sha256', secret);
  h.update(base);
  return h.digest('hex');
}
function signQuotePayload(payload) {
  if (!CURRENT_SECRET) return undefined;
  const base = buildSignBase(payload);
  return signWith(CURRENT_SECRET, base);
}
function verifyQuoteSignature(record, signature) {
  if (!signature || !CURRENT_SECRET) return false;
  const base = buildSignBase(record);
  const primary = signWith(CURRENT_SECRET, base);
  if (primary === signature) return true;
  if (PREV_SECRET) {
    const prev = signWith(PREV_SECRET, base);
    if (prev === signature) return true;
  }
  return false;
}

function createQuote({ pickup, dropoff, productType='standard' }) {
  const pickupPoint = { type: 'Point', coordinates: [pickup.lng, pickup.lat] };
  const dropoffPoint = { type: 'Point', coordinates: [dropoff.lng, dropoff.lat] };
  const components = computeComponents({ pickupPoint, dropoffPoint, productType });
  const quoteId = crypto.randomUUID();
  const expiresAt = Date.now() + QUOTE_TTL_MS;
  const record = {
    quoteId,
    expiresAt,
    createdAt: Date.now(),
    pickup: pickupPoint,
    dropoff: dropoffPoint,
    productType,
    components,
    total: components.total,
    version: currentPricingVersion(),
    nonce: crypto.randomBytes(8).toString('hex')
  };
  record.signature = signQuotePayload(record);
  // Note: we only mark nonce as consumed when the quote is actually applied to a ride
  // Persist: prefer Redis (atomic TTL) else memory
  const ttlSec = Math.ceil(QUOTE_TTL_MS / 1000);
  if (redis && redis.status().ready) {
    redis.setValue(`quote:${quoteId}`, record, ttlSec).catch(()=>{});
    // We don't maintain active gauge from Redis count (needs scan); keep memory gauge best-effort
  } else {
    quotes.set(quoteId, record);
    metrics.quotes_active = quotes.size;
  }
  metrics.quotes_issued_total += 1;
  return { quoteId, expiresAt, currency: 'NGN', pricingVersion: currentPricingVersion(), signature: record.signature, payload: {
    pickup: { lat: pickup.lat, lng: pickup.lng },
    dropoff: { lat: dropoff.lat, lng: dropoff.lng },
    productType,
    version: currentPricingVersion(),
    components,
    total: components.total,
    expiresAt,
    nonce: record.nonce
  }, ...components };
}

function markQuoteApplied(quoteId) {
  // Called after successful ride creation with quote
  if (quotes.has(quoteId)) {
    metrics.quotes_applied_total += 1;
    try {
      const rec = quotes.get(quoteId);
      if (rec && rec.expiresAt) {
        const ageMs = Date.now() - (rec.createdAt || (rec.expiresAt - QUOTE_TTL_MS));
        try { require('./metricsRegistry').bridgeQuoteAge(ageMs); } catch(_) {}
      }
    } catch(_) {}
    // We intentionally retain the quote until TTL expiry to allow idempotent retries
  }
}
function markQuoteMismatch() { metrics.quotes_mismatch_total += 1; }

function recordNonceReplay() { metrics.quotes_nonce_replay_total = (metrics.quotes_nonce_replay_total||0)+1; }
module.exports = { createQuote, markQuoteApplied, markQuoteMismatch, signQuotePayload, verifyQuoteSignature, STATELESS_ONLY, usedNonces, consumeNonce, recordNonceReplay, currentPricingVersion, bumpPricingVersion };