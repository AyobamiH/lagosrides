const request = require('supertest');
const app = require('../index');

async function signupRider(phone){
  const res = await request(app).post('/api/users/signup').send({ name:'R Test', phone, password:'Password1!' });
  if (res.status !== 201) throw new Error('Rider signup failed '+res.status);
  return res.body.accessToken;
}
async function signupDriver(phone){
  const res = await request(app).post('/api/drivers/signup').send({ name:'D Test', phone, password:'Password1!' });
  if (res.status !== 201) throw new Error('Driver signup failed '+res.status+': '+res.text);
  const login = await request(app).post('/api/drivers/login').send({ phone, password:'Password1!' });
  if (![200,201].includes(login.status)) throw new Error('Driver login failed '+login.status);
  return login.body.accessToken || login.body.token;
}

describe('auth middleware array roles', () => {
  let riderToken, driverToken;
  beforeAll(async () => {
    const base = '+1555';
    riderToken = await signupRider(base + Math.floor(Math.random()*100000));
    driverToken = await signupDriver(base + Math.floor(Math.random()*100000));
  });

  test('rider and driver can create feedback', async () => {
    const r1 = await request(app).post('/api/v1/feedback').set('Authorization', `Bearer ${riderToken}`).send({ message:'Rider feedback OK' });
    expect(r1.status).toBe(201);
    const d1 = await request(app).post('/api/v1/feedback').set('Authorization', `Bearer ${driverToken}`).send({ message:'Driver feedback OK' });
    expect(d1.status).toBe(201);
  });
});
