const request = require('supertest');
const app = require('../index');

async function signupRider(phone){
  const res = await request(app).post('/api/users/signup').send({ name:'Flag Rider', phone, password:'Password1!' });
  if (res.status !== 201) throw new Error('Signup failed '+res.status);
  return res.body.accessToken;
}

describe('Public feature flags endpoint', () => {
  let riderToken;
  beforeAll(async () => {
    riderToken = await signupRider('+15557'+Math.floor(Math.random()*100000));
  });

  test('401 without token', async () => {
    const res = await request(app).get('/api/v1/feature-flags');
    expect(res.status).toBe(401);
  });
  test('returns map for rider token', async () => {
    const res = await request(app).get('/api/v1/feature-flags').set('Authorization', `Bearer ${riderToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toBeDefined();
    expect(typeof res.body).toBe('object');
  });
});
