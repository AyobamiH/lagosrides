const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const RefreshToken = require('../models/RefreshToken');

const JWT_SECRET_CURRENT = process.env.JWT_SECRET || 'dev-secret';
const JWT_SECRET_PREVIOUS = process.env.JWT_SECRET_PREVIOUS || null; // optional fallback during rotation
const ACCESS_TOKEN_TTL = process.env.ACCESS_TOKEN_TTL || '15m';
const REFRESH_TOKEN_TTL_DAYS = parseInt(process.env.REFRESH_TOKEN_TTL_DAYS || '7', 10);
const JWT_ISSUER = process.env.JWT_ISSUER || 'ride-hailing-api';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'ride-clients';

// Revoked JTI store: prefers Redis for horizontal scaling; falls back to in-memory map.
let redisClient = null; try { redisClient = require('../services/redisClient'); } catch(_){}
const revokedJtis = new Map(); // fallback: jti -> expiresAt(ms)
function sweepRevoked() {
  const now = Date.now();
  for (const [k, v] of revokedJtis.entries()) { if (v < now) revokedJtis.delete(k); }
}
const { register } = require('../services/intervalRegistry');
const _sweepHandle = setInterval(sweepRevoked, 60 * 1000);
_sweepHandle.unref?.();
register(_sweepHandle);

function signToken(payload, opts = {}) {
  const jti = crypto.randomUUID();
  return jwt.sign({ ...payload, jti }, JWT_SECRET_CURRENT, {
    expiresIn: ACCESS_TOKEN_TTL,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    ...opts
  });
}

async function generateRefreshToken({ userId, userModel, ip }) {
  const raw = crypto.randomBytes(48).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const doc = await RefreshToken.create({ user: userId, userModel, tokenHash, expiresAt, createdIp: ip });
  return { token: raw, doc };
}

async function rotateRefreshToken({ currentRaw, userId, userModel, ip }) {
  const currentHash = crypto.createHash('sha256').update(currentRaw).digest('hex');
  const existing = await RefreshToken.findOne({ user: userId, userModel, tokenHash: currentHash, revokedAt: { $exists: false } });
  if (!existing) throw new Error('invalid_refresh');
  if (existing.expiresAt.getTime() < Date.now()) throw new Error('expired_refresh');
  existing.revokedAt = new Date();
  existing.revokedIp = ip;
  const { token: newRaw, doc: newDoc } = await generateRefreshToken({ userId, userModel, ip });
  existing.replacedBy = newDoc._id;
  await existing.save();
  return { newRaw, newDoc };
}

async function revokeAccessTokenJti(jti, expSeconds) {
  const expiryMs = Date.now() + (expSeconds * 1000);
  if (redisClient && redisClient.status().ready && redisClient.setValue) {
    try { await redisClient.setValue(`revoked_jti:${jti}`, { exp: expiryMs }, expSeconds); return; } catch(_){}
  }
  revokedJtis.set(jti, expiryMs);
}

async function isJtiRevoked(jti) {
  if (redisClient && redisClient.status().ready && redisClient.getValue) {
    try {
      const rec = await redisClient.getValue(`revoked_jti:${jti}`);
      if (!rec) return false;
      if (rec.exp && rec.exp < Date.now()) return false; // expired TTL will clean it soon
      return true;
    } catch(_){}
  }
  const exp = revokedJtis.get(jti);
  if (!exp) return false;
  if (exp < Date.now()) { revokedJtis.delete(jti); return false; }
  return true;
}

async function hashPassword(plain) {
  const saltRounds = 10;
  return bcrypt.hash(plain, saltRounds);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/**
 * Auth middleware
 * @param {string|string[]|undefined} requiredRoles - Single role or array of allowed roles. If undefined, any authenticated user allowed.
 * @param {{ scopes?: string[] }} opts
 */
function auth(requiredRoles, { scopes = [] } = {}) {
  return async (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'missing_token' });
    try {
      let decoded;
      try {
        decoded = jwt.verify(token, JWT_SECRET_CURRENT, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
      } catch (primaryErr) {
        if (JWT_SECRET_PREVIOUS) {
          try {
            decoded = jwt.verify(token, JWT_SECRET_PREVIOUS, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
            const metrics = require('../services/metrics');
            metrics.jwt_verify_fallback_total = (metrics.jwt_verify_fallback_total || 0) + 1;
          } catch (fallbackErr) {
            return res.status(401).json({ error: 'invalid_token' });
          }
        } else {
          return res.status(401).json({ error: 'invalid_token' });
        }
      }
      if (await isJtiRevoked(decoded.jti)) return res.status(401).json({ error: 'token_revoked' });
      req.user = decoded;
      try {
        const { mergeContext } = require('../services/requestContext');
        mergeContext({ userId: decoded.sub, role: decoded.role });
      } catch(_) {}

      // Role authorization
      if (requiredRoles) {
        if (Array.isArray(requiredRoles)) {
          if (!requiredRoles.includes(decoded.role)) {
            return res.status(403).json({ error: 'forbidden' });
          }
        } else if (decoded.role !== requiredRoles) {
          return res.status(403).json({ error: 'forbidden' });
        }
      }

      // Scope authorization
      if (scopes.length) {
        const userScopes = decoded.scopes || [];
        const missing = scopes.filter(s => !userScopes.includes(s));
        if (missing.length) return res.status(403).json({ error: 'missing_scopes', details: missing });
      }
      return next();
    } catch (e) {
      return res.status(401).json({ error: 'invalid_token' });
    }
  };
}

module.exports = {
  signToken,
  generateRefreshToken,
  rotateRefreshToken,
  revokeAccessTokenJti,
  auth,
  hashPassword,
  verifyPassword
};
