const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../index');
const Ride = require('../models/Ride');
const { signToken } = require('../middleware/auth');
const { registerMigration } = require('../services/pricingMigrations');
const { initDb, dropData, closeDb } = require('./testDb');

// Register a sample migration to version 2 for test purposes
registerMigration(2, (ride) => {
  if (ride.pricing) {
    ride.pricing.migrationApplied = true;
  }
});

describe('Pricing migration application', () => {
  let riderId; let token; let rideId;
  beforeAll(async () => {
    await initDb();
    riderId = new mongoose.Types.ObjectId();
    token = 'Bearer ' + signToken({ sub: riderId.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] });
    const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat: 6.55, lng: 3.35 };
    // Create ride without quote so pricing.pricingVersion not set; manually inject pricing doc for test
    const r = await Ride.create({ rider: riderId, pickup:{ type:'Point', coordinates:[pickup.lng,pickup.lat]}, dropoff:{ type:'Point', coordinates:[dropoff.lng,dropoff.lat]}, status:'searching', fare:500, pricing: { version:1, components:{ base:150 }, quotedFare:500 } });
    rideId = r._id.toString();
  });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('GET ride triggers migration to version 2 (in-memory upgrade)', async () => {
    const res = await request(app).get(`/api/v1/rides/${rideId}`).set('Authorization', token);
    expect(res.status).toBe(200);
    expect(res.body.ride.pricing.version).toBe(2); // updated after migration
    expect(res.body.ride.pricing.migrationApplied).toBe(true);
  });
});
