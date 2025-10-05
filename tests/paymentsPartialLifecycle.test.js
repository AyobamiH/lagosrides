const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../index');
const Ride = require('../models/Ride');
const { signToken } = require('../middleware/auth');
const { initDb, dropData, closeDb } = require('./testDb');

function riderToken(riderId) { return 'Bearer ' + signToken({ sub: riderId.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }

describe('Payments partial capture & refund lifecycle', () => {
  let riderId; let rideId; let auth;
  beforeAll(async () => {
    await initDb();
    riderId = new mongoose.Types.ObjectId();
    auth = riderToken(riderId);
  });
  beforeEach(async () => {
    const ride = await Ride.create({ rider: riderId, pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.01]}, fare: 1000, status:'completed' });
    rideId = ride._id.toString();
  });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('initiate -> partial capture -> final capture -> partial refund -> full refund', async () => {
    // initiate
    const init = await request(app).post('/api/v1/payments').set('Authorization', auth).send({ rideId, method:'card' });
    expect(init.status).toBe(201);
    const paymentId = init.body.paymentId;
    // partial capture 400
    const cap1 = await request(app).post(`/api/v1/payments/${paymentId}/capture`).set('Authorization', auth).send({ amount: 400 });
    expect(cap1.status).toBe(200);
    expect(cap1.body.capturedAmount).toBe(400);
    // second partial capture 600 -> reaches full
    const cap2 = await request(app).post(`/api/v1/payments/${paymentId}/capture`).set('Authorization', auth).send({ amount: 600 });
    expect(cap2.status).toBe(200);
    expect(cap2.body.status).toBe('captured');
    expect(cap2.body.capturedAmount).toBe(1000);
    // partial refund 300
    const ref1 = await request(app).post(`/api/v1/payments/${paymentId}/refund`).set('Authorization', auth).send({ amount: 300 });
    expect(ref1.status).toBe(200);
    expect(ref1.body.status).toBe('captured'); // still captured, not fully refunded
    expect(ref1.body.refundedAmount).toBe(300);
    // final refund 700 (remaining)
    const ref2 = await request(app).post(`/api/v1/payments/${paymentId}/refund`).set('Authorization', auth).send({ amount: 700 });
    expect(ref2.status).toBe(200);
    expect(ref2.body.status).toBe('refunded');
    expect(ref2.body.refundedAmount).toBe(1000);
    // over-refund should now fail
    const ref3 = await request(app).post(`/api/v1/payments/${paymentId}/refund`).set('Authorization', auth).send({ amount: 10 });
    expect(ref3.status).toBe(409);
  });

  test('over-capture prevented', async () => {
    const init = await request(app).post('/api/v1/payments').set('Authorization', auth).send({ rideId, method:'card' });
    const paymentId = init.body.paymentId;
    const cap = await request(app).post(`/api/v1/payments/${paymentId}/capture`).set('Authorization', auth).send({ amount: 1200 });
    expect([400,409]).toContain(cap.status); // invalid_amount or capture_exceeds_remaining
  });
});
