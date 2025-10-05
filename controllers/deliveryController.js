const Delivery = require('../models/Delivery');
const { estimateRoute } = require('../services/routing');
const { getSurgeMultiplier } = require('../services/surge');
const { calculateFare } = require('../services/pricing');
const metrics = require('../services/metrics');
const { deliveryCreateSchema, deliveryPatchSchema, validateJoi } = require('../services/schemas');

function emitEvent(name, payload) {
  try { const { emitDomainEvent } = require('../services/events'); if (emitDomainEvent) return emitDomainEvent(name, payload); } catch(_) {}
  try { process.emit && process.emit(name, payload); } catch(_) {}
}

exports.create = async (req, res) => {
  try {
  const { error, value } = validateJoi(deliveryCreateSchema, req.body || {});
  if (error) return res.status(400).json({ error:'validation_failed', details: error });
  let { pickup, dropoff, packageType='small', instructions } = value;
    if (packageType === 'envelope') packageType = 'small';
    if (!pickup || !dropoff || typeof pickup.lat !== 'number' || typeof pickup.lng !== 'number') return res.status(400).json({ error:'validation_failed', details:[{ field:'pickup', msg:'invalid' }]});
    if (typeof dropoff.lat !== 'number' || typeof dropoff.lng !== 'number') return res.status(400).json({ error:'validation_failed', details:[{ field:'dropoff', msg:'invalid' }]});
    const pickupPoint = { type:'Point', coordinates:[pickup.lng, pickup.lat] };
    const dropoffPoint = { type:'Point', coordinates:[dropoff.lng, dropoff.lat] };
    const route = estimateRoute(pickupPoint, dropoffPoint);
    const surgeMultiplier = getSurgeMultiplier(pickupPoint);
    const fare = calculateFare({ distanceKm: route.distanceKm, etaMinutes: route.etaMinutes, productType: 'standard', surgeMultiplier });
    const d = await Delivery.create({ sender: req.user.sub, pickup: pickupPoint, dropoff: dropoffPoint, packageType, instructions, status:'matching', pricing:{ fare, etaMinutes: route.etaMinutes, surgeMultiplier } });
    metrics.deliveries_created_total = (metrics.deliveries_created_total||0)+1;
    emitEvent('delivery.created', { deliveryId: d._id.toString(), sender: req.user.sub, fare });
    // Start cascade asynchronously
    try { const { startDeliveryCascade } = require('../services/deliveryCascade'); startDeliveryCascade({ delivery: d, options: {} }); } catch(_) {}
    return res.status(201).json({ deliveryId: d._id, fare, etaMinutes: route.etaMinutes, status: d.status });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
};

exports.get = async (req, res) => {
  try {
    const d = await Delivery.findById(req.params.id);
    if (!d) return res.status(404).json({ error:'not_found' });
    if (d.sender.toString() !== req.user.sub) return res.status(403).json({ error:'forbidden' });
    const etag = `W/"${d.updatedAt.getTime()}-${d._id}"`;
    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.setHeader('ETag', etag);
      return res.status(304).end();
    }
    res.setHeader('ETag', etag);
    return res.json({ delivery: d });
  } catch (e) {
    return res.status(500).json({ error:'internal_error' }); }
};

exports.patch = async (req, res) => {
  try {
    const d = await Delivery.findById(req.params.id);
    if (!d) return res.status(404).json({ error:'not_found' });
    if (d.sender.toString() !== req.user.sub) return res.status(403).json({ error:'forbidden' });
    if (!['requested','matching'].includes(d.status)) return res.status(409).json({ error:'immutable_state' });
  const { error, value } = validateJoi(deliveryPatchSchema, req.body || {});
  if (error) return res.status(400).json({ error:'validation_failed', details: error });
  const { dropoff, instructions } = value;
    let fareChanged = false;
    if (dropoff && typeof dropoff.lat === 'number' && typeof dropoff.lng === 'number') {
      d.dropoff = { type:'Point', coordinates:[dropoff.lng, dropoff.lat] };
      fareChanged = true;
    }
    if (instructions) d.instructions = instructions;
    if (fareChanged) {
      try {
        const route = estimateRoute(d.pickup, d.dropoff);
        const surgeMultiplier = getSurgeMultiplier(d.pickup);
        const newFare = calculateFare({ distanceKm: route.distanceKm, etaMinutes: route.etaMinutes, productType:'standard', surgeMultiplier });
        if (d.pricing) { d.pricing.fare = newFare; d.pricing.etaMinutes = route.etaMinutes; d.pricing.surgeMultiplier = surgeMultiplier; }
      } catch(_){}
    }
    await d.save();
    return res.json({ deliveryId: d._id, status: d.status, pricing: d.pricing });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
};

exports.cancel = async (req, res) => {
  try {
    const d = await Delivery.findById(req.params.id);
    if (!d) return res.status(404).json({ error:'not_found' });
    if (d.sender.toString() !== req.user.sub) return res.status(403).json({ error:'forbidden' });
    if (['delivered','cancelled'].includes(d.status)) return res.status(409).json({ error:'immutable_state' });
    d.status = 'cancelled';
    d.cancellation = { reason: req.body?.reason || 'unspecified', actor:'sender' };
    await d.save();
    metrics.deliveries_cancelled_total = (metrics.deliveries_cancelled_total||0)+1;
    emitEvent('delivery.cancelled', { deliveryId: d._id.toString(), reason: d.cancellation?.reason });
    return res.json({ status: d.status, cancellation: d.cancellation });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
};

exports.accept = async (req, res) => {
  try {
    const { id } = req.params;
    const driverId = req.user.sub; // assuming driver auth
    const d = await Delivery.findById(id);
    if (!d) return res.status(404).json({ error:'not_found' });
    if (!['matching','assigned'].includes(d.status)) return res.status(409).json({ error:'immutable_state' });
    const { getDeliveryCascade } = require('../services/deliveryCascade');
    const cascade = getDeliveryCascade(id);
    if (!cascade) return res.status(409).json({ error:'no_active_cascade' });
    const response = await cascade.driverResponse({ driverId, accepted: true });
    if (response.error) return res.status(409).json(response);
    const updated = await Delivery.findById(id).lean();
    return res.json({ status: updated.status, driver: updated.driver });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
};
