const request = require('supertest');
const app = require('../index');
const mongoose = require('mongoose');
const { signToken } = require('../middleware/auth');
const { initDb, dropData, closeDb } = require('./testDb');

function riderAuth(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }

describe('Conditional GET delivery', () => {
  let riderId; let auth; let deliveryId;
  beforeAll(async () => { await initDb(); riderId = new mongoose.Types.ObjectId(); auth = riderAuth(riderId); });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('ETag + If-None-Match cycle', async () => {
    const create = await request(app).post('/api/v1/deliveries').set('Authorization', auth).send({ pickup:{lat:6.5,lng:3.3}, dropoff:{lat:6.55,lng:3.35}, packageType:'small' });
    expect(create.status).toBe(201);
    deliveryId = create.body.deliveryId;
    const first = await request(app).get(`/api/v1/deliveries/${deliveryId}`).set('Authorization', auth);
    expect(first.status).toBe(200);
    const etag = first.headers['etag'];
    expect(etag).toBeTruthy();
    const second = await request(app).get(`/api/v1/deliveries/${deliveryId}`).set('Authorization', auth).set('If-None-Match', etag);
    expect(second.status).toBe(304);
  });
});
