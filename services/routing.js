// Simple routing service: Haversine distance and ETA estimate
function toRad(deg) { return deg * Math.PI / 180; }

function haversineDistance([lng1, lat1], [lng2, lat2]) {
  const R = 6371; // km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lng2 - lng1);
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

function estimateRoute(pickup, dropoff) {
  // pickup/dropoff: { coordinates: [lng, lat] }
  const distanceKm = haversineDistance(pickup.coordinates, dropoff.coordinates);
  const etaMinutes = Math.max(1, Math.round(distanceKm / 0.5 * 5)); // crude: 0.5km per 5min
  return { distanceKm: Number(distanceKm.toFixed(2)), etaMinutes };
}

module.exports = { estimateRoute };
