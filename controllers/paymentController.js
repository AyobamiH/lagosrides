const Payment = require('../models/Payment');
const Ride = require('../models/Ride');
const metrics = require('../services/metrics');
const { paymentInitiateSchema, validateJoi } = require('../services/schemas');

function emitEvent(name, payload) {
  try { const { emitDomainEvent } = require('../services/events'); if (emitDomainEvent) return emitDomainEvent(name, payload); } catch(_) {}
  try { process.emit && process.emit(name, payload); } catch(_) {}
}

const { httpError } = require('../services/errors');
let startSpan; try { ({ startSpan } = require('../services/tracing')); } catch(_) { startSpan = () => ({ end(){} }); }

exports.initiate = async (req, res, next) => {
  try {
    const { error, value } = validateJoi(paymentInitiateSchema, req.body || {});
    if (error) throw httpError('validation_failed', error.details || error.message);
  const { rideId, method, amount: clientAmount, currency: clientCurrency } = value;
    const idemp = req.headers['idempotency-key'];
    const ride = await Ride.findById(rideId);
    if (!ride) throw httpError('ride_not_found');
    // Idempotency by key first
    if (idemp) {
      const same = await Payment.findOne({ userId: req.user.sub, idempotencyKey: idemp });
      if (same) return res.json({ paymentId: same._id, status: same.status, amount: same.amount });
    }
    // Basic one-active-per ride+user guard
    const existing = await Payment.findOne({ rideId, userId: req.user.sub, status: { $in:['initiated','authorized'] } });
  if (existing && !idemp) return res.json({ paymentId: existing._id, status: existing.status, amount: existing.amount });
    let amount = ride.fare || 0;
    if (typeof clientAmount === 'number' && clientAmount > 0) {
      // Cap client-specified amount at ride fare if fare known (>0)
      if (ride.fare && clientAmount > ride.fare) amount = ride.fare; else amount = clientAmount;
    }
    const currency = clientCurrency || 'USD';
    const pay = await Payment.create({ rideId, userId: req.user.sub, method, amount, currency, status:'initiated', idempotencyKey: idemp, capturedAmount: 0, refundedAmount: 0 });
    metrics.payment_initiated_total = (metrics.payment_initiated_total||0)+1;
    emitEvent('payment.initiated', { paymentId: pay._id.toString(), rideId: rideId.toString(), userId: req.user.sub, amount, method });
    if (method === 'card') {
      pay.status = 'authorized';
      pay.authorizedAt = new Date();
      await pay.save();
      metrics.payment_authorized_total = (metrics.payment_authorized_total||0)+1;
      emitEvent('payment.authorized', { paymentId: pay._id.toString() });
    }
  return res.status(201).json({ paymentId: pay._id, status: pay.status, amount, currency });
  } catch (e) { return next(e); }
};

exports.get = async (req, res, next) => {
  try {
    const p = await Payment.findById(req.params.paymentId);
    if (!p) throw httpError('not_found');
    if (p.userId.toString() !== req.user.sub) throw httpError('forbidden');
    const etag = `W/"${p.updatedAt.getTime()}-${p._id}"`;
    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.setHeader('ETag', etag);
      return res.status(304).end();
    }
    res.setHeader('ETag', etag);
    return res.json({ payment: p });
  } catch (e) { return next(e); }
};

exports.capture = async (req, res, next) => {
  let span;
  try {
    span = startSpan('payment.capture');
    const p = await Payment.findById(req.params.paymentId);
    if (!p) throw httpError('not_found');
    if (p.userId.toString() !== req.user.sub) throw httpError('forbidden');
    if (!['authorized','captured'].includes(p.status)) throw httpError('invalid_state');
    // Idempotency for capture (optional header Idempotency-Key)
    const idemp = req.headers['idempotency-key'];
    const crypto = require('crypto');
    const hashedKey = idemp ? crypto.createHash('sha256').update(idemp).digest('hex') : null;
    const retentionMs = parseInt(process.env.PAYMENT_IDEMPOTENCY_RETENTION_MS || (7*24*60*60*1000).toString(), 10);
    if (idemp) {
      // Re-fetch existing capture result snapshot if this key already used
      if (!p.captureIdempotency) p.captureIdempotency = {};
      // Backward compatibility: allow plaintext or hashed lookup
      let prior = p.captureIdempotency[idemp] || p.captureIdempotency[hashedKey];
      // Migrate plaintext to hashed if found
      if (!prior && p.captureIdempotency[idemp]) {
        p.captureIdempotency[hashedKey] = p.captureIdempotency[idemp];
        delete p.captureIdempotency[idemp];
        prior = p.captureIdempotency[hashedKey];
      }
      if (prior) {
        return res.json({ paymentId: p._id, status: p.status, capturedAmount: p.capturedAmount, idempotent: true });
      }
    }
    const amount = typeof req.body?.amount === 'number' ? req.body.amount : p.amount;
  if (amount <= 0 || amount > p.amount) throw httpError('invalid_amount');
    if (!p.capturedAmount) p.capturedAmount = 0;
    // Idempotent partial capture: do not exceed total
    const remaining = p.amount - p.capturedAmount;
  if (amount > remaining) throw httpError('capture_exceeds_remaining', { remaining });
    p.capturedAmount += amount;
    if (p.capturedAmount === p.amount) {
      p.status = 'captured';
      if (!p.capturedAt) p.capturedAt = new Date();
      metrics.payment_captured_total = (metrics.payment_captured_total||0)+1;
      // Record latency from initiation to full capture
      try { if (p.createdAt) require('../services/metrics').recordPaymentInitToCapture(p.capturedAt.getTime() - p.createdAt.getTime()); } catch(_) {}
    } else {
      metrics.payment_capture_partial_total = (metrics.payment_capture_partial_total||0)+1;
    }
    if (idemp) {
      if (!p.captureIdempotency) p.captureIdempotency = {};
      p.captureIdempotency[hashedKey] = { at: new Date(), amount };
      // Prune old entries
      const now = Date.now();
      let evicted = 0;
      for (const [k,v] of Object.entries(p.captureIdempotency)) {
        if (v && v.at && (now - new Date(v.at).getTime()) > retentionMs) { delete p.captureIdempotency[k]; evicted++; }
      }
      if (evicted) {
        metrics.payment_idempotency_evictions_total = (metrics.payment_idempotency_evictions_total||0)+evicted;
      }
    }
    // Optimistic concurrency: save with version check if document has a version key (__v)
    try {
      await p.save();
    } catch (err) {
      if (/E11000/.test(err.message) || err.versionError) throw httpError('concurrent_update');
      throw err;
    }
    emitEvent('payment.captured', { paymentId: p._id.toString(), amount });
    return res.json({ paymentId: p._id, status: p.status, capturedAmount: p.capturedAmount });
  } catch (e) { return next(e); } finally { try { span && span.end(); } catch(_) {} }
};

exports.refund = async (req, res, next) => {
  let span;
  try {
    span = startSpan('payment.refund');
    const p = await Payment.findById(req.params.paymentId);
    if (!p) throw httpError('not_found');
    if (p.userId.toString() !== req.user.sub) throw httpError('forbidden');
    if (!['captured','refunded'].includes(p.status)) throw httpError('invalid_state');
    // Idempotency for refund (optional header Idempotency-Key)
    const idemp = req.headers['idempotency-key'];
    const crypto = require('crypto');
    const hashedKey = idemp ? crypto.createHash('sha256').update(idemp).digest('hex') : null;
    const retentionMs = parseInt(process.env.PAYMENT_IDEMPOTENCY_RETENTION_MS || (7*24*60*60*1000).toString(), 10);
    if (idemp) {
      if (!p.refundIdempotency) p.refundIdempotency = {};
      let prior = p.refundIdempotency[idemp] || p.refundIdempotency[hashedKey];
      if (!prior && p.refundIdempotency[idemp]) {
        p.refundIdempotency[hashedKey] = p.refundIdempotency[idemp];
        delete p.refundIdempotency[idemp];
        prior = p.refundIdempotency[hashedKey];
      }
      if (prior) {
        return res.json({ paymentId: p._id, status: p.status, refundedAmount: p.refundedAmount, idempotent: true });
      }
    }
    const amount = typeof req.body?.amount === 'number' ? req.body.amount : (p.capturedAmount || p.amount);
  if (amount <= 0) throw httpError('invalid_amount');
    if (!p.capturedAmount) p.capturedAmount = p.amount; // backward compatibility
    if (!p.refundedAmount) p.refundedAmount = 0;
    const refundable = p.capturedAmount - p.refundedAmount;
  if (amount > refundable) throw httpError('refund_exceeds_captured', { refundable });
    p.refundedAmount += amount;
    const smallThreshold = parseInt(process.env.SMALL_PAYMENT_AUTO_REFUND_THRESHOLD || '100', 10);
    if (p.refundedAmount === p.capturedAmount || (p.amount <= smallThreshold && p.refundedAmount > 0)) {
      // For small payments (<= threshold) treat any refund as full refund to simplify legacy flow expectations
  p.status = 'refunded';
      p.refundedAt = new Date();
      // Normalize fully refunded amount if small-payment shortcut triggered
      if (p.amount <= smallThreshold) p.refundedAmount = p.capturedAmount; 
  metrics.payment_refunded_total = (metrics.payment_refunded_total||0)+1;
      // Record latency from capture to refund if fully refunded and capturedAt present
      try { if (p.capturedAt && p.refundedAt) require('../services/metrics').recordPaymentCaptureToRefund(p.refundedAt.getTime() - p.capturedAt.getTime()); } catch(_) {}
    } else {
      metrics.payment_refund_partial_total = (metrics.payment_refund_partial_total||0)+1;
    }
    if (idemp) {
      if (!p.refundIdempotency) p.refundIdempotency = {};
      p.refundIdempotency[hashedKey] = { at: new Date(), amount };
      const now = Date.now();
      let evicted = 0;
      for (const [k,v] of Object.entries(p.refundIdempotency)) {
        if (v && v.at && (now - new Date(v.at).getTime()) > retentionMs) { delete p.refundIdempotency[k]; evicted++; }
      }
      if (evicted) metrics.payment_idempotency_evictions_total = (metrics.payment_idempotency_evictions_total||0)+evicted;
    }
    try {
      await p.save();
    } catch (err) {
      if (/E11000/.test(err.message) || err.versionError) throw httpError('concurrent_update');
      throw err;
    }
    emitEvent('payment.refunded', { paymentId: p._id.toString(), amount });
    return res.json({ paymentId: p._id, status: p.status, refundedAmount: p.refundedAmount });
  } catch (e) { return next(e); } finally { try { span && span.end(); } catch(_) {} }
};
