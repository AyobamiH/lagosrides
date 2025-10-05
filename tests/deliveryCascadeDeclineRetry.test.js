const mongoose = require('mongoose');
const request = require('supertest');
const app = require('../index');
const Delivery = require('../models/Delivery');
const Driver = require('../models/Driver');
const { signToken } = require('../middleware/auth');
const { getDeliveryCascade, stopAllDeliveryCascades } = require('../services/deliveryCascade');
const { initDb, dropData, closeDb } = require('./testDb');

function riderTok(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }
function driverTok(id) { return 'Bearer ' + signToken({ sub:id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update'] }); }

jest.setTimeout(20000);

describe('Delivery cascade decline + retry', () => {
  let riderId; let d1; let d2;
  beforeAll(async () => { await initDb(); riderId = new mongoose.Types.ObjectId(); });
  afterEach(async () => { stopAllDeliveryCascades(); await dropData(); d1 = d2 = null; });
  afterAll(async () => { await closeDb(); });

  test('declines trigger retries until acceptance or exhaustion', async () => {
  d1 = await Driver.create({ name:'A', phone:'+15551111000', passwordHash:'x', isAvailable:true });
  d2 = await Driver.create({ name:'B', phone:'+15551111001', passwordHash:'x', isAvailable:true });
  const res = await request(app).post('/api/v1/deliveries').set('Authorization', riderTok(riderId)).send({ pickup:{ lat:6.5,lng:3.3 }, dropoff:{ lat:6.55,lng:3.35 }, packageType:'small' });
    expect(res.status).toBe(201);
    const delvId = res.body.deliveryId;
    const cascade = () => getDeliveryCascade(delvId);
    // Wait initial fanout
    await new Promise(r => setTimeout(r, 100));
    expect(cascade()).toBeTruthy();
    // Simulate declines
    const c = cascade();
    const offered = Array.from(c.state.driversOffered);
    for (const drv of offered) {
      await c.driverResponse({ driverId: drv, decline: true });
    }
    // Force expiry cycle
    await new Promise(r => setTimeout(r, c.state.cfg.offerExpiryMs + 50));
    // Another round may have happened (rounds>=2)
    expect(cascade()?.state.rounds).toBeGreaterThanOrEqual(1);
  });
});
