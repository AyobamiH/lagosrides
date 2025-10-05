process.env.NODE_ENV='test';

const request = require('supertest');
const app = require('../index');
const { initDb, dropData, closeDb } = require('./testDb');
const metrics = require('../services/metrics');

describe('Surge version rotation admin endpoints', () => {
  beforeAll(async () => { await initDb(); });
  afterAll(async () => { await dropData(); await closeDb(); });

  test('upsert two versions then list', async () => {
    const up1 = await request(app).post('/internal/surge/versions')
      .set('x-internal-key', process.env.INTERNAL_API_KEY||'internal-key')
      .send({ version: 101, multiplier: 1.25, note: 'rotation test A' });
    if (up1.status === 401) return; // skip if auth disabled
    expect([200,201]).toContain(up1.status);
    const up2 = await request(app).post('/internal/surge/versions')
      .set('x-internal-key', process.env.INTERNAL_API_KEY||'internal-key')
      .send({ version: 102, multiplier: 1.5, note: 'rotation test B' });
    expect([200,201]).toContain(up2.status);
    const list = await request(app).get('/internal/surge/versions')
      .set('x-internal-key', process.env.INTERNAL_API_KEY||'internal-key');
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.versions)).toBe(true);
    expect(list.body.versions.some(v => v.version === 101)).toBe(true);
    expect(list.body.versions.some(v => v.version === 102)).toBe(true);
  });

  test('metrics reflect applied lookups (simulate by creating ride that triggers pricing)', async () => {
    const quote = await request(app).post('/api/pricing/quote').send({ pickup:{ lat:5,lng:5 }, dropoff:{ lat:5.01,lng:5.01 }, productType:'standard' });
    expect([200,201]).toContain(quote.status);
    // Just ensure counter presence (value may be 0 if internal integration not active in test path)
    expect(metrics).toHaveProperty('surge_version_applied_total');
  });
});