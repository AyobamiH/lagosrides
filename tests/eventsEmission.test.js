const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const User = require('../models/User');
const Driver = require('../models/Driver');
const { startOfferCascade, stopAllCascades } = require('../services/offerCascade');
const { domainEvents } = require('../services/events');

jest.setTimeout(15000);

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); stopAllCascades(); });

function once(event) {
  return new Promise(resolve => {
    const off = domainEvents.on(event, payload => { off(); resolve(payload); });
  });
}

describe('Domain events emission', () => {
  it('emits ride.assigned after offer acceptance', async () => {
    const rider = await User.create({ name: 'E-Rider', phone:'90001', paymentMethods:['card']});
    const driver = await Driver.create({ name:'E-Driver', phone:'90002', productTypes:['standard'], isAvailable:true, location:{ type:'Point', coordinates:[3.38,6.52] }});
    // create ride manually to control cascade directly
    const ride = await Ride.create({ rider: rider._id, pickup:{ type:'Point', coordinates:[3.38,6.52]}, dropoff:{ type:'Point', coordinates:[3.39,6.53]}, productType:'standard', fare: 1000 });
    // Start cascade with injected driver list
    const assignedPromise = once('ride.assigned');
  await startOfferCascade({ ride, pickupPoint: ride.pickup, productType:'standard', riderId: rider._id, options:{ maxOffers:1, offerExpiryMs: 3000 }, drivers: [driver] });
    // Simulate driver response accept
    const ctrl = require('../services/offerCascade').getCascade(ride._id);
    expect(ctrl).toBeTruthy();
    await ctrl.driverResponse({ driverId: driver._id, accepted: true });
    const evt = await assignedPromise;
    expect(evt).toHaveProperty('rideId', ride._id.toString());
    expect(evt).toHaveProperty('driverId', driver._id.toString());
  });
});
