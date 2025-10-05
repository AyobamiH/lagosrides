const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(user) { return `Bearer ${signToken({ sub:user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

async function createRide(rider) {
  const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
  const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
  const { quoteId, payload, signature } = q.body;
  const resp = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
  expect(resp.status).toBe(201); return resp.body.rideId;
}

describe('Payment lifecycle', () => {
  test('initiate -> authorize -> capture -> refund', async () => {
    const rider = await User.create({ name:'PayR', phone:'+17770000001', paymentMethods:['card'] });
    const rideId = await createRide(rider);
    // Initiate
    const init = await request(app).post('/api/v1/payments').set('Authorization', riderAuth(rider)).send({ rideId, method:'card', amount:100, currency:'USD' });
    expect(init.status).toBe(201);
    const paymentId = init.body.paymentId;
    // Capture
    const cap = await request(app).post(`/api/v1/payments/${paymentId}/capture`).set('Authorization', riderAuth(rider)).send({ amount:100 });
    expect(cap.status).toBe(200);
    // Refund
    const ref = await request(app).post(`/api/v1/payments/${paymentId}/refund`).set('Authorization', riderAuth(rider)).send({ amount:50 });
    expect(ref.status).toBe(200);
    expect(ref.body.status).toBe('refunded');
  });
});
