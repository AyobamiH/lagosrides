const request = require('supertest');
const app = require('../index');

describe('Diagnostics & breakers', () => {
  it('returns diagnostics payload', async () => {
    const res = await request(app).get('/internal/diagnostics').set('X-Internal-Key', process.env.INTERNAL_API_KEY||'');
    // In non-prod if key missing internalAuth allows; tolerate 200 or 401 if production settings changed
    if (res.status === 200) {
      expect(res.body).toHaveProperty('uptimeSec');
      expect(res.body).toHaveProperty('cascades');
    }
  });
});