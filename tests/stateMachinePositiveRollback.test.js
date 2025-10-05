const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
const { signToken } = require('../middleware/auth');
const { getCascade, stopAllCascades } = require('../services/offerCascade');

jest.setTimeout(15000);

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); stopAllCascades(); });

function riderToken(user) { return `Bearer ${signToken({ sub: user._id.toString(), role: 'rider', scopes:['ride:create'] })}`; }
function driverToken(driver) { return `Bearer ${signToken({ sub: driver._id.toString(), role: 'driver', scopes:['ride:lifecycle'] })}`; }

async function requestRide(rider) {
  return request(app)
    .post('/api/v1/rides/request')
    .set('Authorization', riderToken(rider))
    .send({ pickup:{ lat:6.5244, lng:3.3792 }, dropoff:{ lat:6.53, lng:3.39 }, productType:'standard', paymentMethod:'card' });
}

describe('Positive rollback assigned -> searching (pre en_route_to_pickup)', () => {
  it('allows rollback with confirm flag while still in assigned', async () => {
    const rider = await User.create({ name: 'R', phone: '7101', paymentMethods:['card'] });
    const driver = await Driver.create({ name: 'D', phone: '8101', productTypes:['standard'], isAvailable:true, location:{ type:'Point', coordinates:[3.3792,6.5244] } });

  const rideResp = await requestRide(rider);
    expect(rideResp.status).toBe(201);
    const rideId = rideResp.body.rideId;
  // Stop any active cascade to avoid it mutating status during test
  const cascade = getCascade(rideId);
  if (cascade) cascade.stop();
  // Simulate assignment cleanly
  let ride = await Ride.findById(rideId);
  ride.offers = [{ driver: driver._id, status:'accepted', respondedAt:new Date(), sentAt:new Date(), expiresAt:new Date(Date.now()+10000) }];
  ride.driver = driver._id;
  ride.status = 'assigned';
  ride.matchedAt = new Date();
  await ride.save();

    // Perform rollback (decline with confirm) while assigned (before en_route_to_pickup)
    const declineResp = await request(app)
      .post(`/api/v1/rides/${rideId}/decline`)
      .set('Authorization', driverToken(driver))
      .send({ confirm: 'decline' });
    expect(declineResp.status).toBe(200);
    expect(declineResp.body.status).toBe('searching');


    ride = await Ride.findById(rideId);
  expect(ride.status).toBe('searching');
    // Audit trail should contain an entry for assigned -> searching
    const auditEntry = ride.audit.find(a => a.from === 'assigned' && a.to === 'searching');
    expect(auditEntry).toBeTruthy();
  });
});
