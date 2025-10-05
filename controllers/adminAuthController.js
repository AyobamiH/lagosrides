const { signToken } = require('../middleware/auth');
const logger = require('../services/logger');
const mongoose = require('mongoose');
let redisClient = null; try { redisClient = require('../services/redisClient'); } catch(_) {}

// Persistent audit collection for issuance events
const AdminTokenIssueSchema = new mongoose.Schema({
  issuedAt: { type: Date, default: Date.now, index: true },
  role: { type: String },
  scopes: { type: [String] },
  scopesCount: { type: Number },
  ip: { type: String },
  ua: { type: String },
  hash: { type: String, index: true }
}, { versionKey: false });
const AdminTokenIssue = mongoose.models.AdminTokenIssue || mongoose.model('AdminTokenIssue', AdminTokenIssueSchema, 'admin_token_issues');

// Simple rate limit: max N issuances per IP window
const ADMIN_ISSUE_LIMIT = parseInt(process.env.ADMIN_TOKEN_ISSUE_LIMIT || '20', 10);
const ADMIN_ISSUE_WINDOW_SEC = parseInt(process.env.ADMIN_TOKEN_ISSUE_WINDOW_SEC || '900', 10); // 15m default
async function rateLimitIssue(ip) {
  if (!ip) return true;
  const key = `admin_issue:${ip}`;
  try {
    if (redisClient && redisClient.incr) {
      const count = await redisClient.incr(key, ADMIN_ISSUE_WINDOW_SEC);
      return count <= ADMIN_ISSUE_LIMIT;
    }
  } catch(_) { /* fallback */ }
  // In-memory fallback (very light, not persistent)
  if (!global.__adminIssueMap) global.__adminIssueMap = new Map();
  const now = Date.now();
  const rec = global.__adminIssueMap.get(ip) || { count: 0, reset: now + ADMIN_ISSUE_WINDOW_SEC * 1000 };
  if (now > rec.reset) { rec.count = 0; rec.reset = now + ADMIN_ISSUE_WINDOW_SEC * 1000; }
  rec.count += 1; global.__adminIssueMap.set(ip, rec);
  return rec.count <= ADMIN_ISSUE_LIMIT;
}

// Issues short-lived admin/ops tokens using ADMIN_SHARED_SECRET.
// Body: { secret, role?, scopes? }
// role defaults to 'ops'. Allowed roles: ['ops','admin'].
// scopes validated against a permitted allowlist.
const ALLOWED_SCOPES = new Set([
  'ride:assign:manual',
  'driver:kyc:approve',
  'internal:metrics:read',
  'internal:surge:rotate',
  'internal:pricing:migrate'
]);

exports.issue = async (req, res) => {
  try {
    const { secret, role = 'ops', scopes = [] } = req.body || {};
    if (!secret || secret !== process.env.ADMIN_SHARED_SECRET) {
      return res.status(401).json({ error: 'invalid_admin_secret' });
    }
  const ip = req.ip;
  // Metrics reference (single require to avoid duplicate identifier issues in tooling)
  let metricsRef; try { metricsRef = require('../services/metrics'); } catch(_) { metricsRef = null; }
  if (metricsRef) metricsRef.admin_token_issue_attempt_total = (metricsRef.admin_token_issue_attempt_total||0)+1;
    const allowed = await rateLimitIssue(ip);
    if (!allowed) {
      if (metricsRef) metricsRef.admin_token_rate_limited_total = (metricsRef.admin_token_rate_limited_total||0)+1;
      return res.status(429).json({ error: 'admin_issue_rate_limited' });
    }
    if (!['ops','admin'].includes(role)) return res.status(400).json({ error: 'unsupported_role' });
    const filtered = scopes.filter(s => ALLOWED_SCOPES.has(s));
    // Core scopes by role
    if (role === 'admin') {
      if (!filtered.includes('driver:kyc:approve')) filtered.push('driver:kyc:approve');
    }
    const token = signToken({ sub: 'ops-'+role, role: role, scopes: filtered }, { expiresIn: process.env.ADMIN_TOKEN_TTL || '30m' });
  if (metricsRef) metricsRef.admin_token_issued_total = (metricsRef.admin_token_issued_total||0)+1;
    // Structured audit log (no secret value persisted)
    try {
      const ua = req.headers['user-agent'] || 'n/a';
      const entry = { role, scopes: filtered, scopesCount: filtered.length, ip, ua };
  logger.info('admin_token_issued', entry);
  try { require('../services/auditLogger').audit({ actorType:'internal', actorId: ip, action:'admin_token_issued', entityType:'admin_token', meta:{ role, scopes: filtered } }); } catch(_) {}
      // Persist audit (hash scope+role+ip+ts minute for light dedupe correlation)
      try {
        const crypto = require('crypto');
        const basis = `${role}|${filtered.sort().join(',')}|${ip}|${(Date.now()/60000)|0}`;
        const hash = crypto.createHash('sha256').update(basis).digest('hex');
  await AdminTokenIssue.insertMany([{ issuedAt: new Date(), ...entry, hash }]);
      } catch(e) { logger.warn('admin_token_audit_persist_fail', { error: e.message }); }
    } catch(_) {}
    return res.status(201).json({ accessToken: token, role, scopes: filtered });
  } catch (e) {
    return res.status(500).json({ error: 'internal_error' });
  }
};
