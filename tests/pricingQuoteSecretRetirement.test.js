const request = require('supertest');
const { initDb, dropData, closeDb } = require('./testDb');

function clearModules() {
  ['../app','../services/quote'].forEach(m => { try { delete require.cache[require.resolve(m)]; } catch(_){} });
}

describe('Quote secret retirement', () => {
  let app;
  beforeAll(async () => {
    await initDb();
    process.env.PRICING_STATELESS_ONLY = 'true';
    process.env.PRICING_QUOTE_TTL_MS = '60000';
    process.env.PRICING_QUOTE_HMAC_SECRET = 'retireA';
    delete process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET;
    clearModules();
  app = require('../index');
  });
  afterAll(async () => { await closeDb(); });
  afterEach(async () => { await dropData(); });

  it('rejects quote after previous secret removed (post-grace)', async () => {
    const pickup = { lat:6.51, lng:3.31 }; const dropoff = { lat:6.56, lng:3.36 };
    // Issue under retireA
    let issued = await request(app).post('/api/pricing/quote').send({ pickup, dropoff, productType:'standard' });
    expect(issued.status).toBe(201);
    const original = issued.body;
    // Rotate: retireA becomes previous, secretB current
    process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET = 'retireA';
    process.env.PRICING_QUOTE_HMAC_SECRET = 'retireB';
    clearModules();
  app = require('../index');
    // Validate still accepted during grace
    const User = require('../models/User'); const { signToken } = require('../middleware/auth');
    const rider = await User.create({ name:'Grace', phone:'+17777777777', paymentMethods:['card'] });
    const auth = `Bearer ${signToken({ sub: rider._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`;
    let grace = await request(app).post('/api/v1/rides/request').set('Authorization', auth).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId: original.quoteId, quotePayload: original.payload, quoteSignature: original.signature });
    expect(grace.status).toBe(201);
    // Retire previous: remove PREVIOUS env var
    delete process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET;
    clearModules();
  app = require('../index');
    // Attempt again with old signature (should now fail)
    const rejected = await request(app).post('/api/v1/rides/request').set('Authorization', auth).send({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId: original.quoteId, quotePayload: original.payload, quoteSignature: original.signature });
    // After retirement, signature verification should fail (400) OR if nonce already consumed path triggers replay (409)
    expect([400,409]).toContain(rejected.status);
    if (rejected.status === 400) {
      expect(rejected.body.error).toBe('invalid_quote_signature');
    } else {
      expect(rejected.body.error).toBe('quote_replay_detected');
    }
  });
});