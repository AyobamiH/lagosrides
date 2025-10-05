// Simple pricing: base + per_km + per_min
const logger = require('./logger');
function calculateFare({ distanceKm, etaMinutes, productType, surgeMultiplier = 1 }) {
  const base = productType === 'premium' ? 400 : 150; // NGN
  const perKm = productType === 'premium' ? 80 : 40; // NGN
  const perMin = productType === 'premium' ? 10 : 5; // NGN
  const fareRaw = (base + distanceKm * perKm + etaMinutes * perMin) * surgeMultiplier;
  const fare = Math.max(200, Math.round(fareRaw));
  try { logger.debug('pricing_calc', { distanceKm, etaMinutes, productType, surgeMultiplier, fare }); } catch(_) {}
  return fare;
}

module.exports = { calculateFare };
