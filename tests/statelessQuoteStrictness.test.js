const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

process.env.PRICING_STATELESS_ONLY = 'true';
process.env.PRICING_QUOTE_HMAC_SECRET = 'strict-secret';

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(user) { return `Bearer ${signToken({ sub:user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

describe('Stateless quote strictness (positive + replay)', () => {
  test('happy path ride create with stateless quote', async () => {
    const rider = await User.create({ name:'SR', phone:'+18887770001', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    expect(q.status).toBe(201);
    const { quoteId, payload, signature } = q.body;
    const create = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
    expect(create.status).toBe(201);
  });

  test('replay nonce detection', async () => {
    const rider = await User.create({ name:'SR2', phone:'+18887770002', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.6, lng:3.4 };
    const q = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    const { quoteId, payload, signature } = q.body;
    const first = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
    expect(first.status).toBe(201);
    const second = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload:payload, quoteSignature:signature });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('quote_replay_detected');
  });
});
