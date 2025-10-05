const { initDb, dropData, closeDb } = require('./testDb');
const mongoose = require('mongoose');
const Ride = require('../models/Ride');
const { applyTransition } = require('../services/stateMachine');

describe('Ride Lifecycle State Machine', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await closeDb(); });
  afterEach(async () => { await dropData(); });

  test('valid transitions', async () => {
    const ride = await Ride.create({
      rider: new mongoose.Types.ObjectId(),
      pickup: { type: 'Point', coordinates: [0,0] },
      dropoff: { type: 'Point', coordinates: [0.01,0.01] },
      productType: 'standard'
    });
    ride.status = 'searching';
    applyTransition(ride, 'offer_pending');
    ride.driver = new mongoose.Types.ObjectId();
    ride.status = 'assigned';
    applyTransition(ride, 'en_route_to_pickup');
    applyTransition(ride, 'arrived_pickup');
    applyTransition(ride, 'on_trip');
    applyTransition(ride, 'completed');
    expect(ride.completedAt).toBeTruthy();
  });
});
