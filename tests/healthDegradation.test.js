process.env.PRICE_DEGRADED = 'true';
process.env.INTERNAL_API_KEY = 'ik';

const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

describe('Health endpoint with degradation flags', () => {
  test('returns degraded status and pricing flag', async () => {
    const res = await request(app).get('/internal/health').set('X-Internal-Key','ik');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.degradation.pricing.state).toBe('degraded');
  });
});
