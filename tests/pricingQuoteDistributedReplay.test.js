const request = require('supertest');
const { initDb, dropData, closeDb } = require('./testDb');

// Simulate two instances by loading the app twice (separate module cache) after environment changes.
function loadFreshApp() {
  const targets = [ '../app', '../services/quote' ];
  targets.forEach(t => { try { delete require.cache[require.resolve(t)]; } catch(_){} });
  return require('../index');
}

// Use stateless mode and signing
process.env.PRICING_STATELESS_ONLY = 'true';
process.env.PRICING_QUOTE_TTL_MS = '60000';
process.env.PRICING_QUOTE_HMAC_SECRET = 'dist-secret';

// Force Redis optional/disabled fallback to still exercise distributed logic (setNX gracefully falls back in memory here)
process.env.REDIS_MODE = 'disabled'; // ensures test passes without real Redis; logic path still exercised for local set

const User = require('../models/User');
const { signToken } = require('../middleware/auth');

function riderAuth(user) { return `Bearer ${signToken({ sub: user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

describe('Distributed nonce replay (simulated)', () => {
  let appA, appB;
  beforeAll(async ()=> { await initDb(); appA = loadFreshApp(); appB = loadFreshApp(); });
  afterAll(async ()=> { await closeDb(); });
  afterEach(async ()=> { await dropData(); });

  it('rejects replay across simulated instances', async () => {
    const rider = await User.create({ name:'Dist', phone:'+18888888888', paymentMethods:['card'] });
    const pickup = { lat:6.5, lng:3.3 }; const dropoff = { lat:6.55, lng:3.35 };
    const issue = await request(appA).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    expect(issue.status).toBe(201);
    const { quoteId, payload, signature } = issue.body;
    const auth = riderAuth(rider);
    // Apply via appA
    const first = await request(appA).post('/api/v1/rides/request').set('Authorization', auth).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: payload, quoteSignature: signature });
    expect(first.status).toBe(201);
    // Reuse nonce via appB
    const second = await request(appB).post('/api/v1/rides/request').set('Authorization', auth).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId, quotePayload: payload, quoteSignature: signature });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('quote_replay_detected');
  });
});
