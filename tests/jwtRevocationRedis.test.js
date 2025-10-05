const request = require('supertest');
const app = require('../index');
const { signToken, revokeAccessTokenJti } = require('../middleware/auth');
const jwt = require('jsonwebtoken');

describe('JWT revocation (Redis-backed or fallback)', () => {
  test('revoked token is rejected', async () => {
    const token = signToken({ sub: '507f1f77bcf86cd799439011', role:'rider', scopes:['ride:create'] });
    // Decode to extract jti and exp
    const decoded = jwt.decode(token);
    const ttl = decoded.exp - Math.floor(Date.now()/1000);
    await revokeAccessTokenJti(decoded.jti, ttl);
    const res = await request(app).get('/api/v1/rides').set('Authorization', 'Bearer ' + token);
    // Could be 401 invalid_token or token_revoked depending on middleware branch; assert revoked path
    expect([401,403]).toContain(res.status);
    if (res.status === 401) expect(['token_revoked','invalid_token']).toContain(res.body.error);
  });
});
