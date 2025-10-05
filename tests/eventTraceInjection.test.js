const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { domainEvents } = require('../services/events');
const { signToken } = require('../middleware/auth');

function riderAuth(userId) { return 'Bearer ' + signToken({ sub:userId.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }

async function createRide(user) {
  const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat:6.55, lng:3.35 };
  const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
  const { quoteId, payload, signature } = q.body;
  const rideReq = await request(app).post('/api/v1/ride/request').set('Authorization', riderAuth(user._id)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
  return rideReq.body.rideId;
}

describe('Event trace injection', () => {
  beforeAll(async () => { await initDb(); });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('payment.initiated carries _trace with requestId + emittedAt', async () => {
    const user = await User.create({ name:'TraceUser', phone:'+18005550999', paymentMethods:['card'] });
    const events = [];
    const off = domainEvents.on('payment.initiated', p => events.push(p));
    const rideId = await createRide(user);
    // payment initiation already done via ride request (card auto-authorize flow may emit initiated+authorized)
    // We initiate a second payment to ensure we explicitly trigger if first suppressed by idempotency logic.
    await request(app).post('/api/v1/payments').set('Authorization', riderAuth(user._id)).send({ rideId, method:'card' });
    off();
    expect(events.length).toBeGreaterThan(0);
    const payload = events[0];
    expect(payload._trace).toBeTruthy();
    expect(typeof payload._trace.requestId).toBe('string');
    expect(payload._trace.requestId.length).toBeGreaterThan(0);
    expect(new Date(payload._trace.emittedAt).getTime()).toBeGreaterThan(0);
  });
});
