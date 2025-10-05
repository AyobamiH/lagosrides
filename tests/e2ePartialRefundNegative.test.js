process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const User = require('../models/User');

// Scenario: Attempt to refund more than captured + attempt double over-refund to ensure consistent error & idempotency does not mask invalid attempts.

describe('E2E Negative Refund Overrun', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await dropData(); await closeDb(); });

  let riderToken; let riderId; let driverToken; let driverId; let rideId; let paymentId; let paymentAmount;

  test('bootstrap rider & driver', async () => {
    const r = await request(app).post('/api/users/signup').send({ name:'R Over', phone:'+16660001111', password:'Password1!' });
    riderToken = r.body.accessToken || r.body.token; riderId = r.body.userId;
    await User.findByIdAndUpdate(riderId, { $set: { paymentMethods:['card'] } });
    const d = await request(app).post('/api/drivers/signup').send({ name:'D Over', phone:'+16660002222', password:'Password1!' });
    driverToken = d.body.accessToken || d.body.token; driverId = d.body.driverId;
  });

  test('create & complete ride', async () => {
    const q = await request(app).post('/api/pricing/quote').send({ pickup:{ lat:2,lng:2 }, dropoff:{ lat:2.02,lng:2.02 }, productType:'standard' });
    const { quoteId, payload: quotePayload, signature: quoteSignature } = q.body;
    const rr = await request(app).post('/api/v1/rides/request')
      .set('Authorization','Bearer '+riderToken)
      .send({ pickup:{ lat:2,lng:2 }, dropoff:{ lat:2.02,lng:2.02 }, productType:'standard', paymentMethod:'card', quoteId, quotePayload, quoteSignature });
    rideId = rr.body.rideId;
    const ride = await Ride.findById(rideId); ride.driver = driverId; ride.status='assigned'; await ride.save();
    const acceptable = [200,409,400];
    let res = await request(app).post(`/api/v1/rides/${rideId}/arrive`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
    res = await request(app).post(`/api/v1/rides/${rideId}/start`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
    res = await request(app).post(`/api/v1/rides/${rideId}/complete`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
  });

  test('initiate + capture payment', async () => {
    const init = await request(app).post('/api/v1/payments')
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','neg-init-1')
      .send({ rideId, method:'card', amount:0 });
    paymentId = init.body.paymentId; paymentAmount = init.body.amount;
    const cap = await request(app).post(`/api/v1/payments/${paymentId}/capture`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','neg-cap-1')
      .send({ amount: paymentAmount });
    expect(cap.status).toBe(200);
  });

  test('over-refund attempt rejected', async () => {
    const over = paymentAmount + 50;
    const ref = await request(app).post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','neg-ref-over')
      .send({ amount: over });
    expect(ref.status).toBeGreaterThanOrEqual(400);
  });

  test('valid partial then second over-refund still rejected', async () => {
    const partial = Math.max(1, Math.floor(paymentAmount * 0.4));
    const partResp = await request(app).post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','neg-ref-part')
      .send({ amount: partial });
    expect(partResp.status).toBe(200);
    // Now attempt to refund more than remaining
    const remaining = paymentAmount - partial;
    const over2 = remaining + 10;
    const ref2 = await request(app).post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','neg-ref-over2')
      .send({ amount: over2 });
    expect(ref2.status).toBeGreaterThanOrEqual(400);
  });
});