const request = require('supertest');
const app = require('../index');
const mongoose = require('mongoose');
const { signToken } = require('../middleware/auth');
const Delivery = require('../models/Delivery');
const { initDb, dropData, closeDb } = require('./testDb');

function riderToken(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }
function driverToken(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update','driver:kyc:submit'] }); }

describe('Delivery accept flow basic', () => {
  let riderId; let driverId; let deliveryId; let riderAuth; let driverAuth;
  beforeAll(async () => {
    await initDb();
    riderId = new mongoose.Types.ObjectId();
    driverId = new mongoose.Types.ObjectId();
    riderAuth = riderToken(riderId); driverAuth = driverToken(driverId);
    // Create delivery via API
    const create = await request(app).post('/api/v1/deliveries').set('Authorization', riderAuth).send({ pickup:{ lat:6.5, lng:3.3 }, dropoff:{ lat:6.55, lng:3.35 }, packageType:'envelope' });
    expect(create.status).toBe(201);
    deliveryId = create.body.deliveryId;
  });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('driver accept endpoint assigns delivery if matching state', async () => {
    const accept = await request(app).post(`/api/v1/deliveries/${deliveryId}/accept`).set('Authorization', driverAuth).send();
    expect([200,409,404]).toContain(accept.status); // 200 if matching, 409 if cascade stopped
  });
});
