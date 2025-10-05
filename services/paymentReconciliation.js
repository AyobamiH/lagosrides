// Daily payment reconciliation summary service
// Aggregates payment states and detects basic inconsistencies (e.g., refunded > captured, captured > amount)
// Exposes a function to run on demand; intended to be scheduled via housekeeping or a dedicated scheduler.

const Payment = require('../models/Payment');
const metrics = require('./metrics');
const logger = require('./logger');

async function runPaymentReconciliation({ now = Date.now() } = {}) {
  const start = Date.now();
  try {
    const pipeline = [
      { $group: { _id: '$status', count: { $sum: 1 }, amountSum: { $sum: '$amount' }, capturedSum: { $sum: { $ifNull: ['$capturedAmount', 0] } }, refundedSum: { $sum: { $ifNull: ['$refundedAmount', 0] } } } }
    ];
    const aggregates = await Payment.aggregate(pipeline);
    let overCaptured = 0; let overRefunded = 0; let anomalies = 0;
    // Sample anomaly checks
    const cursor = Payment.find({}).select('amount capturedAmount refundedAmount status').cursor();
    for await (const p of cursor) {
      if (p.capturedAmount && p.capturedAmount > p.amount) { overCaptured++; anomalies++; }
      if (p.refundedAmount && p.refundedAmount > (p.capturedAmount || p.amount)) { overRefunded++; anomalies++; }
    }
    const result = {
      generatedAt: new Date(now),
      durationMs: Date.now() - start,
      counts: aggregates.reduce((acc, a) => { acc[a._id] = { count: a.count, amountSum: a.amountSum, capturedSum: a.capturedSum, refundedSum: a.refundedSum }; return acc; }, {}),
      anomalies: { overCaptured, overRefunded, total: anomalies }
    };
    metrics.payment_reconciliation_runs_total = (metrics.payment_reconciliation_runs_total||0)+1;
    metrics.payment_reconciliation_anomalies_total = (metrics.payment_reconciliation_anomalies_total||0)+anomalies;
    logger.info('payment_reconcile_summary', { anomalies, overCaptured, overRefunded });
    return result;
  } catch (e) {
    metrics.payment_reconciliation_errors_total = (metrics.payment_reconciliation_errors_total||0)+1;
    logger.error('payment_reconcile_error', { error: e.message });
    return { error: e.message };
  }
}

module.exports = { runPaymentReconciliation };
