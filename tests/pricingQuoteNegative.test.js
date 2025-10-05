const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

// Force stateless-only mode for these tests
process.env.PRICING_STATELESS_ONLY = 'true';
process.env.PRICING_QUOTE_TTL_MS = '500'; // short TTL for expiry test
process.env.PRICING_QUOTE_HMAC_SECRET = 'test-secret-current';

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(user) { return `Bearer ${signToken({ sub: user._id.toString(), role: 'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

describe('Stateless quote negative paths', () => {
  it('rejects missing payload/signature when stateless-only', async () => {
    const rider = await User.create({ name:'R', phone:'+10000000001', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    expect(q.status).toBe(201);
    const { quoteId } = q.body;
    const resp = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', riderAuth(rider))
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId });
    expect(resp.status).toBe(400);
    expect(resp.body.error).toBe('stateless_required_missing_payload');
  });

  it('rejects tampered total (signature mismatch)', async () => {
    const rider = await User.create({ name:'R2', phone:'+10000000002', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    const { quoteId, payload, signature } = q.body;
    // Tamper value
    const tamperedPayload = { ...payload, total: payload.total + 50 };
    const resp = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', riderAuth(rider))
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: tamperedPayload, quoteSignature: signature });
    expect(resp.status).toBe(400);
    expect(resp.body.error).toBe('invalid_quote_signature');
  });

  it('rejects expired quote', async () => {
    const rider = await User.create({ name:'R3', phone:'+10000000003', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    const { quoteId, payload, signature, expiresAt } = q.body;
    const waitMs = Math.max(520, (expiresAt - Date.now()) + 20);
    await new Promise(r => setTimeout(r, waitMs));
    const resp = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', riderAuth(rider))
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: payload, quoteSignature: signature });
    expect(resp.status).toBe(400);
    expect(resp.body.error).toBe('expired_quote');
  });

  it('rejects replayed nonce', async () => {
    const rider = await User.create({ name:'R4', phone:'+10000000004', paymentMethods:['card'] });
    const pickup = { lat:6.51, lng:3.31 }; const dropoff = { lat:6.61, lng:3.41 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    const { quoteId, payload, signature } = q.body;
    // First application (should succeed)
    const first = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', riderAuth(rider))
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: payload, quoteSignature: signature });
    expect(first.status).toBe(201);
    // Second attempt reusing same nonce
    const second = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', riderAuth(rider))
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: payload, quoteSignature: signature });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('quote_replay_detected');
  });
});
