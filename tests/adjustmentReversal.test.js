const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');
const Ride = require('../models/Ride');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(u) { return `Bearer ${signToken({ sub:u._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

async function createRide(user) {
  const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
  const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
  const { quoteId, payload, signature } = q.body;
  const resp = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(user)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
  expect(resp.status).toBe(201); return resp.body.rideId;
}

describe('Adjustment versioning & reversal', () => {
  test('add versioned adjustment then reverse', async () => {
    const rider = await User.create({ name:'Adj', phone:'+19992220001', paymentMethods:['card'] });
    const rideId = await createRide(rider);
    const add = await request(app).post(`/api/v1/rides/${rideId}/adjustments?versioned=true`).set('Authorization', riderAuth(rider)).send({ amount: 25, type:'manual_increase', reason:'test' });
    expect(add.status).toBe(201);
    expect(add.body.version).toBe(1);
    const reverse = await request(app).post(`/api/v1/rides/${rideId}/adjustments/reverse`).set('Authorization', riderAuth(rider)).send({ version:1, reason:'mistake' });
    expect(reverse.status).toBe(201);
    expect(reverse.body.reversed).toBe(true);
  });
});
