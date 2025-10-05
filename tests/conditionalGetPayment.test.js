const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

function riderAuth(userId) { return 'Bearer ' + signToken({ sub:userId.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }

async function createRideAndPayment(user) {
  // minimal ride creation using quote flow (reuse pricing endpoint)
  const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat:6.55, lng:3.35 };
  const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
  const { quoteId, payload, signature } = q.body;
  const rideReq = await request(app).post('/api/v1/ride/request').set('Authorization', riderAuth(user._id)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
  const rideId = rideReq.body.rideId;
  const payInit = await request(app).post('/api/v1/payments').set('Authorization', riderAuth(user._id)).send({ rideId, method:'card' });
  return payInit.body.paymentId;
}

describe('Conditional GET payment', () => {
  let user;
  beforeAll(async () => { await initDb(); });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('ETag + If-None-Match returns 304 for unchanged payment', async () => {
    user = await User.create({ name:'CondPay', phone:'+18005550111', paymentMethods:['card'] });
    const paymentId = await createRideAndPayment(user);
    const first = await request(app).get(`/api/v1/payments/${paymentId}`).set('Authorization', riderAuth(user._id));
    expect(first.status).toBe(200);
    const etag = first.headers['etag'];
    expect(etag).toBeTruthy();
    const second = await request(app).get(`/api/v1/payments/${paymentId}`).set('Authorization', riderAuth(user._id)).set('If-None-Match', etag);
    expect(second.status).toBe(304);
  });
});
