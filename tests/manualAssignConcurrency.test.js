const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
const User = require('../models/User');
const { signToken, hashPassword } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

async function mkDriver(phone) {
  const passwordHash = await hashPassword('Password123!');
  return Driver.create({ phone, passwordHash, name:'Drv', isAvailable:true });
}
function scopeToken(id, scopes) { return `Bearer ${signToken({ sub:id.toString(), role:'ops', scopes })}`; }

async function mkRide() {
  const rider = await User.create({ name:'Rider', phone:'+14440000001', paymentMethods:['card'] });
  return Ride.create({ rider: rider._id, status:'searching', pickup:{ type:'Point', coordinates:[1,1] }, dropoff:{ type:'Point', coordinates:[1.1,1.1] } });
}

describe('Manual assignment concurrency', () => {
  test('two concurrent assigns only one succeeds', async () => {
    const ride = await mkRide();
    const d1 = await mkDriver('+14440000002');
    const d2 = await mkDriver('+14440000003');
    const t = scopeToken(d1._id, ['ride:assign:manual']);
    // Fire two requests at same ride with different drivers
    const [r1, r2] = await Promise.all([
      request(app).post('/api/driver/assign').set('Authorization', t).send({ rideId: ride._id.toString(), driverId: d1._id.toString() }),
      request(app).post('/api/driver/assign').set('Authorization', t).send({ rideId: ride._id.toString(), driverId: d2._id.toString() })
    ]);
    const success = [r1, r2].filter(r => r.status === 200);
    const conflicts = [r1, r2].filter(r => r.status === 409);
    expect(success.length).toBe(1);
    expect(conflicts.length).toBe(1);
  });
});
