const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const { initDb, dropData, closeDb } = require('./testDb');

// Need to set secrets BEFORE requiring auth middleware
process.env.JWT_SECRET = 'current-secret-X';
process.env.JWT_SECRET_PREVIOUS = 'previous-secret-Y';

const { auth } = require('../middleware/auth');
const metrics = require('../services/metrics');

const app = express();
app.get('/protected', auth(), (req,res)=> res.json({ ok:true, subject:req.user.sub }));

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.jwt_verify_fallback_total = 0; });

it('accepts token signed with previous secret and increments fallback metric', async () => {
  const payload = { sub: 'user123', role: 'rider' };
  const legacyToken = jwt.sign(payload, process.env.JWT_SECRET_PREVIOUS, { issuer: process.env.JWT_ISSUER || 'ride-hailing-api', audience: process.env.JWT_AUDIENCE || 'ride-clients', expiresIn: '5m' });
  const res = await request(app).get('/protected').set('Authorization', 'Bearer ' + legacyToken);
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  expect(metrics.jwt_verify_fallback_total).toBe(1);
});

it('rejects token with neither secret', async () => {
  const bad = jwt.sign({ sub:'x' }, 'wrong-secret', { issuer: process.env.JWT_ISSUER || 'ride-hailing-api', audience: process.env.JWT_AUDIENCE || 'ride-clients', expiresIn: '5m' });
  const res = await request(app).get('/protected').set('Authorization', 'Bearer ' + bad);
  expect(res.status).toBe(401);
  expect(metrics.jwt_verify_fallback_total || 0).toBe(0);
});
