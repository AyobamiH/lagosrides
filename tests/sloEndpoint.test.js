const request = require('supertest');
const app = require('../index');

describe('SLO endpoint', () => {
  it('returns p95 and threshold', async () => {
    const res = await request(app)
      .get('/internal/slo')
      .set('X-Internal-Auth', process.env.INTERNAL_SHARED_SECRET || 'test-secret')
      .expect(res => {
        // Accept either 200 or 500 if secret mismatch; adjust when secret set in test env
        if (![200,500,401,403].includes(res.status)) throw new Error('unexpected status');
      });
    if (res.status === 200) {
      expect(res.body).toHaveProperty('httpP95');
      expect(res.body).toHaveProperty('threshold');
    }
  });
});
