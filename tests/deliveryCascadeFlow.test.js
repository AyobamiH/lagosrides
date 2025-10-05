const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const User = require('../models/User');
const { signToken, hashPassword } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

async function mkDriver(phone) { const passwordHash = await hashPassword('Password123!'); return Driver.create({ phone, passwordHash, name:'Drv', isAvailable:true }); }
function driverTok(d) { return `Bearer ${signToken({ sub:d._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] })}`; }
function riderTok(u) { return `Bearer ${signToken({ sub:u._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }

describe('Delivery cascade basic flow', () => {
  test('create -> accept path', async () => {
    const rider = await User.create({ name:'R', phone:'+19991110001', paymentMethods:['card'] });
    const d = await mkDriver('+19991110002');
    const create = await request(app).post('/api/v1/deliveries').set('Authorization', riderTok(rider)).send({ pickup:{lat:1,lng:1}, dropoff:{lat:1.1,lng:1.1}, item:'Box' });
    expect(create.status).toBe(201);
    const deliveryId = create.body.deliveryId;
    const accept = await request(app).post(`/api/v1/deliveries/${deliveryId}/accept`).set('Authorization', driverTok(d)).send();
    expect(accept.status).toBe(200);
    expect(accept.body.status).toBe('assigned');
    // Double accept returns conflict
    const second = await request(app).post(`/api/v1/deliveries/${deliveryId}/accept`).set('Authorization', driverTok(d)).send();
    expect(second.status).toBe(409);
  });
});
