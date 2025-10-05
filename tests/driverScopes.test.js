const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const User = require('../models/User');
const { signToken, hashPassword } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function token(payload) { return `Bearer ${signToken(payload)}`; }

async function createDriver(phone='+19990000001') {
  const passwordHash = await hashPassword('Password123!');
  return Driver.create({ phone, passwordHash, name:'Drv', isAvailable:true, kycStatus:'pending' });
}

describe('Driver scope enforcement', () => {
  test('location update forbidden without driver:position:update', async () => {
    const d = await createDriver();
    const t = token({ sub:d._id.toString(), role:'driver', scopes:['ride:lifecycle'] });
    const res = await request(app).patch('/api/driver/location').set('Authorization', t).send({ lat:1, lng:2 });
    expect(res.status).toBe(403);
  });

  test('KYC submission forbidden without driver:kyc:submit', async () => {
    const d = await createDriver('+19990000002');
    const t = token({ sub:d._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update'] });
    const res = await request(app).post('/api/driver/onboard/kyc').set('Authorization', t).send({ documents:[{ type:'license', id:'X' }] });
    expect(res.status).toBe(403);
  });

  test('manual assignment forbidden without ride:assign:manual scope', async () => {
    // Need a ride; create a rider user and a ride via pricing-less minimal path (quote bypass already prohibited)
    const rider = await User.create({ name:'R', phone:'+16660000001', paymentMethods:['card'] });
    const riderTok = token({ sub:rider._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] });
    const rideResp = await request(app).post('/api/v1/rides/request').set('Authorization', riderTok).send({ pickup:{lat:1,lng:1}, dropoff:{lat:1.1,lng:1.1}, productType:'standard', paymentMethod:'card', quotePayload:{ id:'stub', nonce:'n1', productType:'standard', pickup:{lat:1,lng:1}, dropoff:{lat:1.1,lng:1.1}, total:100, currency:'USD', issuedAt:Date.now(), ttlMs:60000 }, quoteSignature:'invalid' });
    // Expect 400 due to invalid signature (stateless enforced) -> create minimal direct Ride? Instead ensure controller path denies manual assign.
    // We'll create a Ride document directly (bypassing controller) to simulate an active searching ride.
    const Ride = require('../models/Ride');
    const ride = await Ride.create({ rider: rider._id, status:'searching', pickup:{ type:'Point', coordinates:[1,1] }, dropoff:{ type:'Point', coordinates:[1.1,1.1] } });
    const d = await createDriver('+19990000003');
    const t = token({ sub:d._id.toString(), role:'driver', scopes:['driver:position:update','driver:kyc:submit'] });
    const res = await request(app).post('/api/driver/assign').set('Authorization', t).send({ rideId: ride._id.toString(), driverId: d._id.toString() });
    expect(res.status).toBe(403);
  });
});
