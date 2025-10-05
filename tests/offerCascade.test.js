const { initDb, dropData, closeDb } = require('./testDb');
const mongoose = require('mongoose');
const Ride = require('../models/Ride');
const Driver = require('../models/Driver');
const { startOfferCascade, getCascade } = require('../services/offerCascade');

describe('Offer Cascade', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await closeDb(); });
  afterEach(async () => { await dropData(); });

  test('second driver offered after first declines', async () => {
    const ride = await Ride.create({
      rider: new mongoose.Types.ObjectId(),
      pickup: { type: 'Point', coordinates: [3.3792, 6.5244] },
      dropoff: { type: 'Point', coordinates: [3.38, 6.53] },
      productType: 'standard'
    });
    const d1 = await Driver.create({ name: 'D1', phone: '111', productTypes:['standard'], location:{ type:'Point', coordinates:[3.3792,6.5244] }, isAvailable:true });
    const d2 = await Driver.create({ name: 'D2', phone: '222', productTypes:['standard'], location:{ type:'Point', coordinates:[3.37925,6.52445] }, isAvailable:true });
  await startOfferCascade({ ride, pickupPoint: ride.pickup, productType:'standard', riderId: ride.rider, options:{ offerExpiryMs:150 }, drivers:[d1,d2] });
  await new Promise(r=>setTimeout(r,60));
    let r1 = await Ride.findById(ride._id);
    expect(r1.offers.length).toBe(1);
    // Simulate driver 1 declining through cascade interface
    const cascade = getCascade(ride._id);
  await cascade.driverResponse({ driverId: d1._id, accepted: false });
  await new Promise(r=>setTimeout(r,200));
    r1 = await Ride.findById(ride._id);
    expect(r1.offers.length).toBeGreaterThanOrEqual(2);
  }, 5000);
});
