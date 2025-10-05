process.env.KYC_REQUIRE_APPROVAL = 'true';
process.env.ADMIN_SHARED_SECRET = 'test-secret';

const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const { signToken, hashPassword } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function driverTok(d) { return 'Bearer ' + signToken({ sub:d._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] }); }

async function newDriver() { const passwordHash = await hashPassword('Password123!'); return Driver.create({ phone:'+18880000077', passwordHash, name:'DrvX', isAvailable:true, kycStatus:'pending' }); }

describe('Manual KYC approval flow', () => {
  test('submission pending then approved by admin token', async () => {
    const d = await newDriver();
    const sub = await request(app).post('/api/driver/onboard/kyc').set('Authorization', driverTok(d)).send({ documents:[{ type:'license', id:'L1' }] });
    expect(sub.status).toBe(200); expect(sub.body.kycStatus).toBe('pending');
    const issue = await request(app).post('/internal/auth/admin/issue').send({ secret:'test-secret', role:'admin', scopes:['driver:kyc:approve'] });
    expect(issue.status).toBe(201);
    const adminTok = 'Bearer ' + issue.body.accessToken;
    const approve = await request(app).post('/api/driver/onboard/kyc/approve').set('Authorization', adminTok).send({ driverId: d._id.toString() });
    expect(approve.status).toBe(200); expect(approve.body.kycStatus).toBe('approved');
  });
});
