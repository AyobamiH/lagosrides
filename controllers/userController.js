const { normalizePhone, hashEmail } = require('../services/normalization');
const { userSignupSchema, validateJoi } = require('../services/schemas');
const { hashPassword, verifyPassword, signToken, generateRefreshToken } = require('../middleware/auth');
const User = require('../models/User');
const { registerFailedAttempt, resetAttempts, getAttempt } = require('../services/bruteForce');

const { httpError } = require('../services/errors');

exports.signup = async (req, res, next) => {
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) throw httpError('validation_failed', [{ field: 'phone', msg: 'invalid_phone_format' }]);
    const { error, value } = validateJoi(userSignupSchema, body);
    if (error) throw httpError('validation_failed', error);
    if (!req.body.password || req.body.password.length < 8) throw httpError('validation_failed', [{ field: 'password', msg: 'min_length_8' }]);
    const existing = await User.findOne({ phone: value.phone });
    if (existing) throw httpError('bad_request', [{ field: 'phone', msg: 'conflict' }]);
    const passwordHash = await hashPassword(req.body.password);
    const user = await User.create({ ...value, passwordHash, emailHash: value.email ? hashEmail(value.email) : undefined });
    const accessToken = signToken({ sub: user._id.toString(), role: 'rider', scopes: ['ride:create','ride:lifecycle'] });
    const { token: refreshToken } = await generateRefreshToken({ userId: user._id, userModel: 'User', ip: req.ip });
    return res.status(201).json({ accessToken, refreshToken, userId: user._id });
  } catch (e) { return next(e); }
};

exports.login = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    if (!phone) throw httpError('validation_failed', [{ field: 'phone', msg: 'invalid_phone_format' }]);
    const key = `user:${phone}`;
    const attempt = await getAttempt(key);
    if (attempt && attempt.lockUntil > Date.now()) throw httpError('rate_limited', [{ field: 'phone', msg: 'locked', retryAfterMs: attempt.lockUntil - Date.now() }]);
    const user = await User.findOne({ phone });
    if (!user || !user.passwordHash) { await registerFailedAttempt(key); throw httpError('unauthorized'); }
    const ok = await verifyPassword(req.body.password || '', user.passwordHash);
    if (!ok) { const a = await registerFailedAttempt(key); throw httpError('unauthorized', [{ field:'password', msg:'invalid_credentials', remainingBeforeLock: Math.max(0, 5 - a.count) }]); }
    await resetAttempts(key);
    const accessToken = signToken({ sub: user._id.toString(), role: 'rider', scopes: ['ride:create','ride:lifecycle'] });
    const { token: refreshToken } = await generateRefreshToken({ userId: user._id, userModel: 'User', ip: req.ip });
    return res.json({ accessToken, refreshToken, userId: user._id });
  } catch (e) { return next(e); }
};

exports.profile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.sub).select('-passwordHash');
    if (!user) throw httpError('not_found');
    return res.json({ user });
  } catch (e) { return next(e); }
};