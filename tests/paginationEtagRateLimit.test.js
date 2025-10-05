const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const User = require('../models/User');
const { signToken } = require('../middleware/auth');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function riderAuth(user) { return `Bearer ${signToken({ sub:user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] })}`; }
function driverAuth(driver) { return `Bearer ${signToken({ sub:driver._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update'] })}`; }

async function createRide(rider, overrides={}) {
  const base = { pickup:{ lat:6.5, lng:3.3 }, dropoff:{ lat:6.55, lng:3.35 }, productType:'standard', ...overrides };
  const res = await request(app).post('/api/v1/rides/request').set('Authorization', riderAuth(rider)).send(base);
  expect(res.status).toBe(201);
  return res.body.rideId;
}

describe('Pagination, ETag, driver view & rate limiting', () => {
  it('paginates with cursor and returns nextCursor', async () => {
    const rider = await User.create({ name:'R', phone:'+15550000011' });
    // create 5 rides
    for (let i=0;i<5;i++) await createRide(rider);
    const firstPage = await request(app).get('/api/v1/rides?limit=3').set('Authorization', riderAuth(rider));
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.rides.length).toBe(3);
    expect(firstPage.body.nextCursor).toBeTruthy();
    const secondPage = await request(app).get(`/api/v1/rides?limit=3&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`).set('Authorization', riderAuth(rider));
    expect(secondPage.status).toBe(200);
    // Remaining 2 rides on second page (<=3)
    expect(secondPage.body.rides.length).toBeGreaterThanOrEqual(2);
  });

  it('returns ETag on GET and enforces If-Match on PATCH', async () => {
    const rider = await User.create({ name:'R2', phone:'+15550000012' });
    const rideId = await createRide(rider);
    const get1 = await request(app).get(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider));
    expect(get1.headers.etag).toBeTruthy();
    const wrongEtag = 'W/"0-ffffffffffffffffffffffff"';
    const badPatch = await request(app).patch(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider)).set('If-Match', wrongEtag).send({ productType:'premium' });
    expect(badPatch.status).toBe(412);
    const goodPatch = await request(app).patch(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider)).set('If-Match', get1.headers.etag).send({ productType:'premium' });
    expect(goodPatch.status).toBe(200);
  });

  it('rate limits rapid successive PATCH operations', async () => {
    const rider = await User.create({ name:'R3', phone:'+15550000013' });
    const rideId = await createRide(rider);
    // First GET to grab ETag
    const g = await request(app).get(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider));
    const etag = g.headers.etag;
    let allowed = 0; let limited = 0;
    for (let i=0;i<7;i++) {
      const res = await request(app).patch(`/api/v1/rides/${rideId}`).set('Authorization', riderAuth(rider)).set('If-Match', etag).send({ productType: i%2? 'standard':'premium' });
      if (res.status === 200) { allowed++; if (res.headers.etag) { /* update ETag each success */ }
      } else if (res.status === 429) limited++; else if (res.status === 412) { /* ignore */ }
    }
    expect(limited).toBeGreaterThanOrEqual(1);
  });
});
