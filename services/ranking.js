// Driver ranking service
// Score drivers by combining ETA (lower better), rating (higher better), and recency (active more recently preferred)
// This is a placeholder heuristic – refine with real telemetry & A/B experimentation.
const { estimateRoute } = require('./routing');

function rankDrivers({ drivers, pickupPoint }) {
  // drivers: array of Driver mongoose docs (must include location, rating, lastActiveAt)
  // pickupPoint: GeoJSON { type: 'Point', coordinates: [lng, lat] }
  const now = Date.now();
  const scored = drivers.map(d => {
    // Approx distance (straight line) fallback if no proper routing yet
    const driverLoc = d.location?.coordinates;
    let etaMinutes = 5; // default fallback
    if (driverLoc) {
      const route = estimateRoute({ type: 'Point', coordinates: driverLoc }, pickupPoint); // re-use stub
      etaMinutes = route.etaMinutes;
    }
    const rating = d.rating || 5;
    const lastActiveAgeMin = d.lastActiveAt ? (now - new Date(d.lastActiveAt).getTime()) / 60000 : 60;

    // Scoring heuristic:
    // Lower eta is better => subtract
    // Higher rating is better => add weight
    // More recent activity better => subtract age penalty
    const score = (rating * 2) - (etaMinutes * 1.2) - (lastActiveAgeMin * 0.05);
    return { driver: d, etaMinutes, score };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .map(s => ({ driver: s.driver, etaMinutes: s.etaMinutes, score: s.score }));
}

module.exports = { rankDrivers };
