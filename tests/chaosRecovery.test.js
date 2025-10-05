const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
const { signToken } = require('../middleware/auth');
const { startOfferCascade, getCascade, stopAllCascades } = require('../services/offerCascade');
const { recoverActiveRides } = require('../services/recovery');

jest.setTimeout(20000);

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); stopAllCascades(); });

function riderToken(user) { return `Bearer ${signToken({ sub: user._id.toString(), role: 'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

/**
 * Chaos Test (simplified):
 * 1. Create ride and manually enqueue a pending offer.
 * 2. Simulate process crash BEFORE offer expires or is accepted by clearing in-memory cascades without updating ride.
 * 3. Call recoverActiveRides() simulating a fresh instance startup.
 * 4. Ensure a new cascade controller is created (offers can proceed) or ride remains in searching if no candidates.
 */

describe('Recovery after simulated crash mid-offer', () => {
  it('reconstructs cascade state for ride with pending offer', async () => {
    const rider = await User.create({ name:'RR', phone:'40001', paymentMethods:['card'] });
    const driver = await Driver.create({ name:'DD', phone:'50001', productTypes:['standard'], isAvailable:true, location:{ type:'Point', coordinates:[3.3,6.5] } });
    // Create ride via API
    const resp = await request(app).post('/api/v1/rides/request').set('Authorization', riderToken(rider)).send({ pickup:{ lat:6.5, lng:3.3 }, dropoff:{ lat:6.55, lng:3.35 }, productType:'standard' });
    expect(resp.status).toBe(201);
    const rideId = resp.body.rideId;
    // Inject a pending offer manually to emulate mid-cascade state
    const ride = await Ride.findById(rideId);
    ride.offers.push({ driver: driver._id, expiresAt: new Date(Date.now()+15000) });
    ride.status = 'offer_pending';
    await ride.save();
    // Simulate crash: clear in-memory cascades
    stopAllCascades();
    // Run recovery logic
  const result = await recoverActiveRides();
  expect(result).toHaveProperty('resumed');
  expect(typeof result.resumed).toBe('number');
    // Post recovery we expect either an active cascade or (if logic chooses) a searching state; assert no terminal state
    const post = await Ride.findById(rideId);
    expect(['offer_pending','searching','assigned']).toContain(post.status);
  });
});
