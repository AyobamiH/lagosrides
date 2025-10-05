// Export express app without starting server (for tests)
require('./env');
const express = require('express');
const cors = require('cors');
const User = require('./models/User');
const Ride = require('./models/Ride');
const { estimateRoute } = require('./services/routing');
const { calculateFare } = require('./services/pricing');
const { getSurgeMultiplier } = require('./services/surge');
const rideQueue = require('./services/queue');
const { startOfferCascade } = require('./services/offerCascade');
const rideRoutes = require('./routes/rideRoutes');
const { signToken, auth, hashPassword } = require('./middleware/auth');
const Driver = require('./models/Driver');
const { normalizePhone } = require('./services/normalization');
const { userSignupSchema, driverSignupSchema, validateJoi } = require('./services/schemas');
const rateLimit = require('express-rate-limit');
const deliveryRoutes = require('./routes/deliveryRoutes');

const app = express();
app.use(express.json());
app.use(cors());

app.post('/api/users/signup', async (req, res) => {
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'phone', msg: 'invalid_phone_format' }] });
    const { error, value } = validateJoi(userSignupSchema, body);
    if (error) return res.status(400).json({ error: 'validation_failed', details: error });
    if (!req.body.password || req.body.password.length < 8) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'password', msg: 'min_length_8' }] });
    const existing = await User.findOne({ phone: value.phone });
    if (existing) return res.status(409).json({ error: 'conflict', field: 'phone' });
    const passwordHash = await hashPassword(req.body.password);
    const u = await User.create({ ...value, passwordHash });
    const token = signToken({ sub: u._id.toString(), role: 'rider', scopes:['ride:create','ride:lifecycle'] });
    return res.status(201).json({ token, userId: u._id });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

app.post('/api/drivers/signup', async (req, res) => {
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'phone', msg: 'invalid_phone_format' }] });
    const { error, value } = validateJoi(driverSignupSchema, body);
    if (error) return res.status(400).json({ error: 'validation_failed', details: error });
    if (!req.body.password || req.body.password.length < 8) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'password', msg: 'min_length_8' }] });
    const existing = await Driver.findOne({ phone: value.phone });
    if (existing) return res.status(409).json({ error: 'conflict', field: 'phone' });
    const passwordHash = await hashPassword(req.body.password);
    const d = await Driver.create({ ...value, passwordHash, isAvailable:true, location:{ type:'Point', coordinates:[0,0] } });
    const token = signToken({ sub: d._id.toString(), role: 'driver', scopes:['ride:lifecycle','driver:position:update'] });
    return res.status(201).json({ token, driverId: d._id });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

// Rate limiter for quote issuance (defend against brute force probing of signatures)
const quoteLimiter = rateLimit({ windowMs: parseInt(process.env.QUOTE_RATE_WINDOW_MS||'60000',10), max: parseInt(process.env.QUOTE_RATE_MAX||'120',10), standardHeaders: true, legacyHeaders: false });

// Pricing quote generation
app.post('/api/pricing/quote', quoteLimiter, async (req, res) => {
  try {
    const { pickup, dropoff, productType='standard' } = req.body || {};
    if (!pickup || !dropoff || typeof pickup.lat !== 'number' || typeof pickup.lng !== 'number' || typeof dropoff.lat !== 'number' || typeof dropoff.lng !== 'number') {
      return res.status(400).json({ error: 'validation_failed', details: [{ field: 'pickup/dropoff', msg: 'invalid_coordinates' }] });
    }
    const { createQuote } = require('./services/quote');
    const q = createQuote({ pickup, dropoff, productType });
    return res.status(201).json(q);
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

app.post('/api/v1/ride/request', auth('rider'), async (req, res) => {
  try {
    const { pickup, dropoff, productType='standard', paymentMethod } = req.body;
    if (!pickup || !dropoff) return res.status(400).json({ error: 'pickup and dropoff required' });
    const user = await User.findById(req.user.sub);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const pickupPoint = { type: 'Point', coordinates: [pickup.lng, pickup.lat] };
    const dropoffPoint = { type: 'Point', coordinates: [dropoff.lng, dropoff.lat] };
    const route = estimateRoute(pickupPoint, dropoffPoint);
    const surgeMultiplier = getSurgeMultiplier(pickupPoint);
    if (paymentMethod && paymentMethod !== 'cash' && !(user.paymentMethods||[]).length) return res.status(402).json({ error: 'No card on file for selected payment method' });
    const fare = calculateFare({ distanceKm: route.distanceKm, etaMinutes: route.etaMinutes, productType, surgeMultiplier });
    const ride = await Ride.create({ rider: user._id, pickup: pickupPoint, dropoff: dropoffPoint, productType, fare, eta: route.etaMinutes, status: 'searching' });
    const queueId = rideQueue.enqueue({ rideId: ride._id, pickup: pickupPoint, productType });
    (async () => { try { await startOfferCascade({ ride, pickupPoint, productType, riderId: user._id }); } catch(e){ console.error(e); } })();
    return res.status(201).json({ rideId: ride._id, fare, etaMinutes: route.etaMinutes, status: ride.status, queueId });
  } catch (e) { return res.status(500).json({ error: 'Internal server error' }); }
});

app.use('/api/v1/rides', rideRoutes);
// Minimal delivery mount for tests (full production mounts in index.js)
app.use('/api/v1/deliveries', deliveryRoutes);

module.exports = app;
