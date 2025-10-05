const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Ride = require('../models/Ride');
const { signToken } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }

async function seedRide(user, fare=1000) {
  const ride = await Ride.create({ rider: user._id, status:'completed', fare, pickup:{ type:'Point', coordinates:[0,0] }, dropoff:{ type:'Point', coordinates:[1,1] } });
  return ride;
}

describe('Payment capture/refund idempotency', () => {
  test('capture idempotent via key', async () => {
    const user = await User.create({ name:'R', phone:'+18005550123', paymentMethods:['card'] });
  const ride = await seedRide(user, 1000);
    const init = await request(app).post('/api/v1/payments').set('Authorization', riderAuth(user._id)).send({ rideId: ride._id, method:'card', amount: 1000, currency:'USD' });
    expect(init.status).toBe(201);
    const pid = init.body.paymentId;
    const first = await request(app).post(`/api/v1/payments/${pid}/capture`).set('Authorization', riderAuth(user._id)).set('Idempotency-Key','cap-1').send({ amount: 500 });
    expect(first.status).toBe(200); expect(first.body.capturedAmount).toBe(500);
    const second = await request(app).post(`/api/v1/payments/${pid}/capture`).set('Authorization', riderAuth(user._id)).set('Idempotency-Key','cap-1').send({ amount: 500 });
    expect(second.status).toBe(200); expect(second.body.idempotent).toBe(true); expect(second.body.capturedAmount).toBe(500);
  });
  test('refund idempotent via key', async () => {
    const user = await User.create({ name:'R2', phone:'+18005550999', paymentMethods:['card'] });
  const ride = await seedRide(user, 400);
    const init = await request(app).post('/api/v1/payments').set('Authorization', riderAuth(user._id)).send({ rideId: ride._id, method:'card', amount: 400, currency:'USD' });
    const pid = init.body.paymentId;
    await request(app).post(`/api/v1/payments/${pid}/capture`).set('Authorization', riderAuth(user._id)).send({});
    const first = await request(app).post(`/api/v1/payments/${pid}/refund`).set('Authorization', riderAuth(user._id)).set('Idempotency-Key','ref-1').send({ amount: 100 });
    expect(first.status).toBe(200); expect(first.body.refundedAmount).toBe(100);
    const second = await request(app).post(`/api/v1/payments/${pid}/refund`).set('Authorization', riderAuth(user._id)).set('Idempotency-Key','ref-1').send({ amount: 100 });
    expect(second.status).toBe(200); expect(second.body.idempotent).toBe(true); expect(second.body.refundedAmount).toBe(100);
  });
});
