// Very simple surge: if number of active searches in area high, increase multiplier
// For demo, random small surge around busy times
let versioned = null;
try { versioned = require('./surgeVersioned'); } catch(_) {}

function fallbackSurge(pickup) {
  const seed = (pickup.coordinates[0] + pickup.coordinates[1]) % 10;
  if (seed > 7) return 1.5;
  if (seed > 5) return 1.2;
  return 1.0;
}

const logger = require('./logger');
function getSurgeMultiplier(pickup) {
  if (!pickup) return 1.0;
  let mult;
  if (versioned && versioned.currentVersion() > 0) {
    try { mult = versioned.lookupMultiplier(pickup); } catch(_) { mult = fallbackSurge(pickup); }
  } else mult = fallbackSurge(pickup);
  try { logger.debug('surge_lookup', { multiplier: mult, version: versioned? versioned.currentVersion():0 }); } catch(_) {}
  return mult;
}

module.exports = { getSurgeMultiplier };
