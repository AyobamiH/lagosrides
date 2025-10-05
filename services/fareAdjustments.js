// Post-trip fare adjustment service
// Adds structured adjustments (tolls, wait time, detours) and computing final fare.
// Legacy addAdjustment retained; prefer adjustmentAudit.addVersionedAdjustment for version/reversal support.
const Ride = require('../models/Ride');
const logger = require('./logger');
const metrics = require('./metrics');
const { domainEvents } = require('./events');

async function addAdjustment({ rideId, type, amount, currency='NGN', note, actor='system' }) {
  const ride = await Ride.findById(rideId);
  if (!ride) throw new Error('ride_not_found');
  if (!['completed','on_trip'].includes(ride.status)) throw new Error('ride_not_final_or_active');
  ride.adjustments.push({ type, amount, currency, note, actor });
  ride.finalFare = computeFinalFare(ride);
  await ride.save();
  metrics.adjustments_added_total += 1;
  metrics.adjustments_amount_sum += amount;
  const typeKey = `adjustments_type_total_${type}`;
  metrics[typeKey] = (metrics[typeKey]||0) + 1;
  try { logger.info('fare_adjustment_added', { rideId, type, amount, currency, finalFare: ride.finalFare }); } catch (_) {}
  try { domainEvents.emit('ride.fare.adjustment.added', { rideId, type, amount, currency, finalFare: ride.finalFare }); } catch(_) {}
  return { finalFare: ride.finalFare, adjustments: ride.adjustments.map(a => ({ type:a.type, amount:a.amount, currency:a.currency, note:a.note })) };
}

function computeFinalFare(ride) {
  const base = ride.fare || 0;
  const sumAdj = (ride.adjustments||[]).reduce((a,b)=>a + (b.amount||0),0);
  return base + sumAdj;
}

module.exports = { addAdjustment, computeFinalFare };
