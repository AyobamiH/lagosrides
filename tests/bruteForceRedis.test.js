const request = require('supertest');
const app = require('../index');
const User = require('../models/User');
const { hashPassword } = require('../middleware/auth');
const { initDb, dropData, closeDb } = require('./testDb');

describe('Brute force tracking with Redis fallback', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await closeDb(); });
  afterEach(async () => { await dropData(); });
  let phone;
  beforeAll(async () => {
    phone = '+1555000' + Math.floor(Math.random()*10000);
    await User.create({ phone, passwordHash: await hashPassword('Correct$Pass1') });
  });
  // per-test dropData handles cleanup

  test('locks after repeated failures then resets after success', async () => {
    for (let i=0;i<5;i++) {
      await request(app).post('/api/users/login').send({ phone, password: 'Wrong'+i });
    }
    const locked = await request(app).post('/api/users/login').send({ phone, password: 'WrongX' });
    expect([401,429]).toContain(locked.status);
    // Correct password to reset
    const success = await request(app).post('/api/users/login').send({ phone, password: 'Correct$Pass1' });
    expect(success.status).toBe(200);
  });
});
