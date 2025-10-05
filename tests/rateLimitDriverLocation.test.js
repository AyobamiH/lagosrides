const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const { signToken, hashPassword } = require('../middleware/auth');

process.env.DISABLE_REDIS = 'true'; // rely on in-memory fallback limiter

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

async function mkDriver() { const passwordHash = await hashPassword('Password123!'); return Driver.create({ phone:'+12220000001', passwordHash, name:'Drv', isAvailable:true }); }
function tok(d) { return `Bearer ${signToken({ sub:d._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] })}`; }

describe('Driver location rate limit', () => {
  test('exceeds 120 per minute returns 429', async () => {
    const d = await mkDriver();
    const t = tok(d);
    let limited = 0;
    for (let i=0;i<130;i++) {
      const res = await request(app).patch('/api/driver/location').set('Authorization', t).send({ lat: 1 + i/1000, lng: 2 + i/1000 });
      if (res.status === 429) { limited++; break; }
    }
    expect(limited).toBeGreaterThan(0);
  });
});
