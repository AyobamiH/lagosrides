process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const User = require('../models/User');

// Scenario: card payment with two partial captures then partial refund
// Ensures idempotency maps & remaining amount logic behave in end-to-end path.

describe('E2E Partial Capture + Refund lifecycle', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await dropData(); await closeDb(); });

  let riderToken; let riderId; let driverToken; let driverId; let rideId; let paymentId;

  test('bootstrap rider + driver', async () => {
    const r = await request(app).post('/api/users/signup').send({ name:'R Card', phone:'+15550100001', password:'Password1!' });
    expect(r.status).toBe(201); riderToken = r.body.accessToken || r.body.token; riderId = r.body.userId;
    await User.findByIdAndUpdate(riderId, { $set: { paymentMethods:['card'] } });
    const d = await request(app).post('/api/drivers/signup').send({ name:'D Card', phone:'+15550100002', password:'Password1!' });
    expect(d.status).toBe(201); driverToken = d.body.accessToken || d.body.token; driverId = d.body.driverId;
  });

  test('create ride (with quote)', async () => {
    const quote = await request(app).post('/api/pricing/quote').send({ pickup:{ lat:1,lng:1 }, dropoff:{ lat:1.01,lng:1.01 }, productType:'standard' });
    expect([200,201]).toContain(quote.status);
    const { quoteId, payload: quotePayload, signature: quoteSignature } = quote.body;
    const resp = await request(app).post('/api/v1/rides/request')
      .set('Authorization','Bearer '+riderToken)
      .send({ pickup:{ lat:1,lng:1 }, dropoff:{ lat:1.01,lng:1.01 }, productType:'standard', paymentMethod:'card', quoteId, quotePayload, quoteSignature });
    expect(resp.status).toBe(201); rideId = resp.body.rideId;
    const ride = await Ride.findById(rideId); ride.driver = driverId; ride.status = 'assigned'; await ride.save();
  });

  test('complete ride lifecycle quickly', async () => {
    const acceptable = [200,409,400];
    let res = await request(app).post(`/api/v1/rides/${rideId}/arrive`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
    res = await request(app).post(`/api/v1/rides/${rideId}/start`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
    res = await request(app).post(`/api/v1/rides/${rideId}/complete`).set('Authorization','Bearer '+driverToken).send({}); expect(acceptable).toContain(res.status);
  });

  let totalAmount;
  test('initiate payment (card)', async () => {
    const init = await request(app).post('/api/v1/payments')
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','init-partial-1')
      .send({ rideId, method:'card', amount: 0, currency:'USD' }); // let backend use fare
    expect([201,200]).toContain(init.status); paymentId = init.body.paymentId; expect(paymentId).toBeTruthy();
    totalAmount = init.body.amount || 0; expect(totalAmount).toBeGreaterThan(0);
  });

  let firstCaptureAmount; let secondCaptureAmount;
  test('first partial capture (~45% of total)', async () => {
    firstCaptureAmount = Math.max(1, Math.floor(totalAmount * 0.45));
    const cap1 = await request(app).post(`/api/v1/payments/${paymentId}/capture`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','cap-partial-1')
      .send({ amount: firstCaptureAmount });
    expect(cap1.status).toBe(200); expect(cap1.body.capturedAmount).toBe(firstCaptureAmount);
  });

  test('second partial capture (remaining to full)', async () => {
    secondCaptureAmount = totalAmount - firstCaptureAmount;
    const cap2 = await request(app).post(`/api/v1/payments/${paymentId}/capture`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','cap-partial-2')
      .send({ amount: secondCaptureAmount });
    expect(cap2.status).toBe(200); expect(cap2.body.status).toBe('captured'); expect(cap2.body.capturedAmount).toBe(totalAmount);
  });

  test('partial refund (300)', async () => {
    const ref1 = await request(app).post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','refund-partial-1')
      .send({ amount: Math.max(1, Math.floor(totalAmount * 0.33)) });
    expect(ref1.status).toBe(200); expect(['captured','refunded']).toContain(ref1.body.status);
  });

  test('repeat same refund idempotently', async () => {
    const refAgain = await request(app).post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization','Bearer '+riderToken)
      .set('Idempotency-Key','refund-partial-1')
      .send({ amount:300 });
    expect(refAgain.status).toBe(200); expect(refAgain.body.idempotent).toBe(true);
  });
});
