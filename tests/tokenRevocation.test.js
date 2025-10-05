const jwt = require('jsonwebtoken');

describe('Access token manual revocation (middleware unit)', () => {
  beforeAll(() => {
    jest.resetModules();
    process.env.DISABLE_REDIS = 'true';
    process.env.REDIS_OPTIONAL = 'true';
    process.env.JWT_SECRET = 'revocation-secret';
  });

  test('revoked JTI triggers token_revoked', async () => {
    const { signToken, revokeAccessTokenJti, auth } = require('../middleware/auth');
    const token = signToken({ sub: 'user1', role: 'rider', scopes:['ride:lifecycle'] }, { expiresIn: '10m' });
    const decoded = jwt.decode(token);
    await revokeAccessTokenJti(decoded.jti, 600);
    // Build fake req/res
    const req = { headers: { authorization: 'Bearer '+token }, method:'POST', originalUrl:'/api/v1/ride/request' };
    const res = { statusCode:200, headers:{}, status(code){ this.statusCode=code; return this; }, jsonBody:null, json(obj){ this.jsonBody=obj; return this; }, setHeader(k,v){ this.headers[k]=v; } };
    let nextCalled = false;
    const mw = auth('rider');
    await mw(req, res, () => { nextCalled=true; });
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(401);
    expect(res.jsonBody).toBeTruthy();
    expect(res.jsonBody.error).toBe('token_revoked');
  });
});
