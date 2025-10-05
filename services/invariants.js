// Runtime invariants checker for Ride documents.
// Ensures no downstream state without required relational fields.

const Ride = require('../models/Ride');
const logger = require('./logger');

const DOWNSTREAM_STATES_REQUIRE_DRIVER = new Set([
  'assigned','en_route_to_pickup','arrived_pickup','on_trip','completed'
]);

async function checkRideInvariants(limit = 200) {
  const bad = await Ride.find({ status: { $in: Array.from(DOWNSTREAM_STATES_REQUIRE_DRIVER) }, $or: [ { driver: { $exists: false } }, { driver: null } ] }).limit(limit).lean();
  if (bad.length) {
    logger.error('invariant_missing_driver', { count: bad.length, sample: bad.slice(0,5).map(r => r._id.toString()) });
  }
  return bad.length;
}

function startInvariantLoop(intervalMs = 300000) { // 5 min default
  const { register } = require('./intervalRegistry');
  const h = setInterval(() => {
    checkRideInvariants().catch(e => logger.error('invariant_check_error', { error: e.message }));
  }, intervalMs);
  h.unref?.();
  register(h);
}

function stopInvariantLoop() { /* interval handles are cleared centrally; exported for semantic completeness */ }
module.exports = { checkRideInvariants, startInvariantLoop, stopInvariantLoop };
