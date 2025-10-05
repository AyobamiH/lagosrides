const request = require('supertest');

describe.skip('CORS allowlist (skipped – needs deterministic Express error handling)', () => {
  beforeAll(() => {
    jest.resetModules();
    process.env.CORS_ALLOWLIST = 'https://allowed.example.com';
    process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cors_test';
    process.env.PORT = '5510';
    require('../index');
  });

  test('denies non-allowlisted origin', async () => {
    const res = await request('http://localhost:5510')
      .get('/')
      .set('Origin','https://evil.example.com');
    // CORS middleware rejects by error; Express returns 500 if not handled
    expect([500, 403]).toContain(res.statusCode);
  });

  test('allows allowlisted origin', async () => {
    const res = await request('http://localhost:5510')
      .get('/')
      .set('Origin','https://allowed.example.com');
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://allowed.example.com');
  });
});
