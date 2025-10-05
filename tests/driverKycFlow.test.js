const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const { signToken, hashPassword } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function tok(d, scopes) { return `Bearer ${signToken({ sub:d._id.toString(), role:'driver', scopes })}`; }

async function newDriver() {
  const passwordHash = await hashPassword('Password123!');
  return Driver.create({ phone:'+18880000001', passwordHash, name:'Drv', isAvailable:true, kycStatus:'pending' });
}

describe('Driver KYC flow', () => {
  test('documents submission approves and is idempotent', async () => {
    const d = await newDriver();
    const t = tok(d, ['ride:lifecycle','driver:position:update','driver:kyc:submit']);
    const first = await request(app).post('/api/driver/onboard/kyc').set('Authorization', t).send({ documents:[{ type:'license', id:'L1' }] });
    expect(first.status).toBe(200);
    expect(first.body.kycStatus).toBe('approved');
    const second = await request(app).post('/api/driver/onboard/kyc').set('Authorization', t).send({ documents:[{ type:'insurance', id:'I1' }] });
    expect(second.status).toBe(200); // remains approved
    expect(second.body.kycStatus).toBe('approved');
  });
});
