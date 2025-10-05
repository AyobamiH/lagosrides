const { rotateRefreshToken, revokeAccessTokenJti, signToken, auth, generateRefreshToken } = require('../middleware/auth');
const RefreshToken = require('../models/RefreshToken');
const crypto = require('crypto');

exports.refresh = async (req, res) => {
  try {
    const { refreshToken } = req.body || {};
    if (!refreshToken) return res.status(400).json({ error: 'missing_refresh' });
    const hash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    const rt = await RefreshToken.findOne({ tokenHash: hash, revokedAt: { $exists: false } });
    if (!rt) return res.status(401).json({ error: 'invalid_refresh' });
    if (rt.expiresAt.getTime() < Date.now()) return res.status(401).json({ error: 'expired_refresh' });
    const { newRaw } = await rotateRefreshToken({ currentRaw: refreshToken, userId: rt.user, userModel: rt.userModel, ip: req.ip });
    const role = rt.userModel === 'Driver' ? 'driver' : 'rider';
    const scopes = role === 'driver' ? ['ride:lifecycle','driver:position:update'] : ['ride:create','ride:lifecycle'];
    const accessToken = signToken({ sub: rt.user.toString(), role, scopes });
    return res.json({ accessToken, refreshToken: newRaw });
  } catch (e) { return res.status(401).json({ error: e.message }); }
};

exports.logout = async (req, res) => {
  try {
    const decoded = req.user;
    const nowSec = Math.floor(Date.now()/1000);
    const remaining = (decoded.exp || nowSec) - nowSec;
    if (remaining > 0) revokeAccessTokenJti(decoded.jti, remaining);
    return res.json({ revoked: true });
  } catch (e) { return res.status(400).json({ error: 'logout_failed' }); }
};