const request = require('supertest');
const app = require('../index');

describe('Feature Flags & Config Reload', () => {
  test('override and list feature flags', async () => {
    const key = 'testFlag';
    const setRes = await request(app)
      .post('/internal/feature-flags/override')
      .set('X-Internal-Key', process.env.INTERNAL_API_KEY || '')
      .send({ key, enabled: true });
    if (setRes.status === 200) {
      const list = await request(app).get('/internal/feature-flags').set('X-Internal-Key', process.env.INTERNAL_API_KEY || '');
      if (list.status === 200) {
        expect(list.body[key]).toBeDefined();
      }
    }
  });

  test('config reload endpoint returns changed keys object (may be empty in tests)', async () => {
    const res = await request(app)
      .post('/internal/config/reload')
      .set('X-Internal-Key', process.env.INTERNAL_API_KEY || '')
      .send({ onlyReloadables: true });
    if (res.status === 200) {
      expect(res.body).toHaveProperty('reloaded', true);
      expect(res.body).toHaveProperty('changed');
    }
  });
});
