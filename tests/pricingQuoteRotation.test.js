const request = require('supertest');
const { initDb, dropData, closeDb } = require('./testDb');

// Helper to clear cached modules so changed env vars take effect in quote service
function clearQuoteModules() {
  const targets = [
    '../services/quote',
    '../app'
  ];
  targets.forEach(t => { try { delete require.cache[require.resolve(t)]; } catch(_) {} });
}

describe('Quote signature rotation acceptance', () => {
  let app;
  beforeAll(async () => {
    await initDb();
    process.env.PRICING_STATELESS_ONLY = 'true';
    process.env.PRICING_QUOTE_TTL_MS = '60000';
    process.env.PRICING_QUOTE_HMAC_SECRET = 'secretA';
    delete process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET;
    clearQuoteModules();
  app = require('../index');
  });
  afterAll(async () => { await closeDb(); });
  afterEach(async () => { await dropData(); });

  it('accepts quote signed with previous secret after rotation', async () => {
    const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat: 6.55, lng: 3.35 };
    // Issue with secretA
    let resp = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    expect(resp.status).toBe(201);
    const original = resp.body;
    // Rotate: new current = secretB, previous = secretA
    process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET = 'secretA';
    process.env.PRICING_QUOTE_HMAC_SECRET = 'secretB';
    clearQuoteModules();
    // Re-require app to pick up new secrets for verification path
  app = require('../index');
    // Try to apply quote signed under old secret (now previous)
    // Need a user to create ride; minimal user creation bypass (direct model usage could be stubbed, but we reuse existing signup logic or create test rider via DB if route exists).
  clearQuoteModules(); // ensure models re-bound under current env
  const User = require('../models/User');
    const { signToken } = require('../middleware/auth');
    const rider = await User.create({ name:'Rot', phone:'+19999999999', paymentMethods:['card'] });
    const auth = `Bearer ${signToken({ sub: rider._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`;
    const apply = await request(app).post('/api/v1/rides/request')
      .set('Authorization', auth)
      .send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId: original.quoteId, quotePayload: original.payload, quoteSignature: original.signature });
    expect(apply.status).toBe(201);
    expect(apply.body.quoteApplied).toBe(true);
  });
});
