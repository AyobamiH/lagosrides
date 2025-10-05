const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(u) { return `Bearer ${signToken({ sub:u._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

describe('Ride update & retrieval', () => {
  it('lists and fetches a ride, then updates dropoff and productType pre-assignment', async () => {
    const rider = await User.create({ name:'U', phone:'+15550000001' });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.55, lng:3.35 };
  const create = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard' });
  expect(create.status).toBe(201);
    const list = await request(app).get('/api/v1/rides').set('Authorization', riderAuth(rider));
    expect(list.status).toBe(200);
    expect(list.body.rides.length).toBe(1);
  const rideId = list.body.rides[0]._id;
    const get1 = await request(app).get(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider));
    expect(get1.status).toBe(200);
    const patch = await request(app).patch(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider)).send({ productType:'premium', dropoff:{ lat:6.57, lng:3.37 } });
    expect(patch.status).toBe(200);
    expect(patch.body.productType).toBe('premium');
    const get2 = await request(app).get(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider));
    expect(get2.status).toBe(200);
    expect(get2.body.ride.productType).toBe('premium');
  });

  it('rejects update after state moves beyond offer phase', async () => {
    const rider = await User.create({ name:'U2', phone:'+15550000002' });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.55, lng:3.35 };
  const create = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard' });
  const rideId = create.body.rideId;
    // Force state forward: mark as on_trip directly (simplified test path)
    const Ride = require('../models/Ride');
    const ride = await Ride.findById(rideId);
    ride.status = 'on_trip';
    await ride.save();
    const patch = await request(app).patch(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider)).send({ productType:'premium' });
    expect(patch.status).toBe(409);
  });
});
