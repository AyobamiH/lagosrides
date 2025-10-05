const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const rateState = new Map(); // ip -> { count, reset }
function minorLimiter(limit=120, windowMs=60_000) {
  return (req,res,next) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const rec = rateState.get(ip) || { count:0, reset: now + windowMs };
    if (now > rec.reset) { rec.count = 0; rec.reset = now + windowMs; }
    rec.count++; rateState.set(ip, rec);
    if (rec.count > limit) {
      const retrySec = Math.max(1, Math.ceil((rec.reset - now)/1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ error:'rate_limited', retryReset: rec.reset });
    }
    next();
  };
}

// POST /api/v1/feedback  (auth required) { message }
router.post('/', auth(['rider','driver']), minorLimiter(60, 60_000), async (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message || typeof message !== 'string' || message.trim().length < 4) {
      return res.status(400).json({ error: 'validation_failed', details: [{ field: 'message', msg: 'min_length_4' }] });
    }
  const Feedback = /** @type {any} */ (require('../models/Feedback'));
    const metrics = require('../services/metrics');
    // @ts-ignore dynamic runtime user (injected by auth middleware)
    const user = req.user || {};
    const doc = await Feedback.create({
      userId: user.sub,
      role: user.role,
      message: message.trim().slice(0, 2000),
      userAgent: req.headers['user-agent'],
      requestId: req.headers['x-request-id'] || req.headers['x-correlation-id']
    });
    metrics.feedback_submissions_total = (metrics.feedback_submissions_total || 0) + 1;
    return res.status(201).json({ id: doc._id, createdAt: doc.createdAt });
  } catch (e) {
    return res.status(500).json({ error: 'internal_error' });
  }
});

// GET /api/v1/feedback/mine (list user's submissions - optional convenience)
router.get('/mine', auth(['rider','driver']), minorLimiter(120, 60_000), async (req, res) => {
  try {
  const Feedback = /** @type {any} */ (require('../models/Feedback'));
    // @ts-ignore runtime user injection
    const user = req.user || {};
    const list = await Feedback.find({ userId: user.sub }).sort({ createdAt: -1 }).limit(50).lean();
    return res.json({ items: list });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

module.exports = router;
// PATCH /api/v1/feedback/:id  update message
router.patch('/:id', auth(['rider','driver']), minorLimiter(30, 60_000), async (req,res)=>{
  try {
    const { message, lastKnownCreatedAt } = req.body || {};
    if (!message || typeof message !== 'string' || message.trim().length < 4) return res.status(400).json({ error:'validation_failed' });
    const Feedback = /** @type {any} */ (require('../models/Feedback'));
    // @ts-ignore
    const user = req.user || {};
    const doc = await Feedback.findOne({ _id: req.params.id, userId: user.sub });
    if (!doc) return res.status(404).json({ error:'not_found' });
    if (lastKnownCreatedAt && new Date(lastKnownCreatedAt).getTime() !== new Date(doc.createdAt).getTime()) {
      return res.status(409).json({ error:'conflict_version' });
    }
    doc.message = message.trim().slice(0,2000);
    await doc.save();
    return res.json({ updated:true, id: doc._id, createdAt: doc.createdAt });
  } catch(e) { return res.status(500).json({ error:'internal_error' }); }
});

// DELETE /api/v1/feedback/:id  delete own message
router.delete('/:id', auth(['rider','driver']), minorLimiter(30, 60_000), async (req,res)=>{
  try {
    const Feedback = /** @type {any} */ (require('../models/Feedback'));
    // @ts-ignore
    const user = req.user || {};
    const r = await Feedback.deleteOne({ _id: req.params.id, userId: user.sub });
    if (!r.deletedCount) return res.status(404).json({ error:'not_found' });
    return res.json({ deleted:true, id: req.params.id });
  } catch(e){ return res.status(500).json({ error:'internal_error' }); }
});
