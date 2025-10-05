const crypto = require('crypto');
const Payment = require('../models/Payment');
const ArchivedPayment = require('../models/ArchivedPayment');
const { stableStringify } = require('../utils/stableJson');
const metrics = require('./metrics');
const { domainEvents } = require('./events');

const ARCHIVE_PAYMENT_AFTER_DAYS = parseInt(process.env.PAYMENT_ARCHIVE_AFTER_DAYS || '30', 10);
const ARCHIVE_PAYMENT_BATCH_LIMIT = parseInt(process.env.PAYMENT_ARCHIVE_BATCH_LIMIT || '500', 10);
const ARCHIVE_PAYMENT_ENABLED = (process.env.PAYMENT_ARCHIVE_ENABLED || 'false').toLowerCase()==='true';
const TERMINAL_STATUSES = ['refunded','failed','cancelled'];

async function archiveOldPayments(now = Date.now()) {
  if (!ARCHIVE_PAYMENT_ENABLED) return 0;
  const cutoff = new Date(now - ARCHIVE_PAYMENT_AFTER_DAYS * 86400000);
  const criteria = { status: { $in: TERMINAL_STATUSES }, updatedAt: { $lt: cutoff } };
  const list = await Payment.find(criteria).sort({ updatedAt: 1 }).limit(ARCHIVE_PAYMENT_BATCH_LIMIT).lean();
  if (!list.length) return 0;
  const bulkArchive = ArchivedPayment.collection.initializeUnorderedBulkOp();
  const bulkDelete = Payment.collection.initializeUnorderedBulkOp();
  const { redactSnapshot } = require('./pii');
  for (const p of list) {
    let snapshot = { ...p };
    delete snapshot._id; delete snapshot.__v;
    // Integrity v2: exclude volatile Mongo _id already removed; apply redaction then hash redacted snapshot
    const { snapshot: redacted, piiFields, redacted: didRedact, redactionVersion } = redactSnapshot(snapshot);
    snapshot = redacted;
    const json = stableStringify(snapshot);
    const integrityHash = crypto.createHash('sha256').update(json).digest('hex');
    bulkArchive.insert({
      paymentId: p._id,
      archivedAt: new Date(),
      status: p.status,
      amount: p.amount,
      currency: p.currency,
      capturedAmount: p.capturedAmount,
      refundedAmount: p.refundedAmount,
      updatedAt: p.updatedAt,
      data: snapshot,
      integrityHash,
      integrityAlgo: 'sha256',
      integrityVersion: 2,
      canonicalVersion: 2,
      piiFields,
      redacted: didRedact,
      redactionVersion
    });
    bulkDelete.find({ _id: p._id }).deleteOne();
  }
  try {
    await bulkArchive.execute();
    await bulkDelete.execute();
  metrics.payments_archived_total = (metrics.payments_archived_total||0)+list.length;
  try { require('./logger').info('payments_archived', { count: list.length }); } catch(_) {}
  domainEvents.emit('payment.archive.batch', { count: list.length });
    return list.length;
  } catch (e) {
    metrics.payments_archive_failed_total = (metrics.payments_archive_failed_total||0)+1;
    return 0;
  }
}

module.exports = { archiveOldPayments };