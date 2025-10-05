// Outbox pattern for durable domain event publishing to external bus.
// Usage: enqueue(event, payload). A leader loop drains unsent events.
const metrics = require('./metrics');
let OutboxEvent; try { OutboxEvent = require('../models/OutboxEvent'); } catch(_) {}
const MAX_ATTEMPTS = 10;
async function enqueue(event, payload) {
  if (!OutboxEvent) return;
  try { await OutboxEvent.create({ event, payload }); metrics.outbox_enqueued_total = (metrics.outbox_enqueued_total||0)+1; } catch(e) { metrics.outbox_errors_total = (metrics.outbox_errors_total||0)+1; }
}

async function drainBatch(limit = 50) {
  if (!OutboxEvent) return { drained:0 };
  const docs = await OutboxEvent.find({ publishedAt: { $exists: false }, attempts: { $lt: MAX_ATTEMPTS } }).sort({ createdAt:1 }).limit(limit).lean();
  if (!docs.length) return { drained:0 };
  let success = 0;
  for (const d of docs) {
    try {
      const { publish } = require('./eventBus');
      const r = await publish(d.event, d.payload);
      if (r && (r.queued || r.id || r.dropped === false)) {
        await OutboxEvent.updateOne({ _id: d._id }, { $set: { publishedAt: new Date() }, $inc: { attempts:1 } });
        success++;
      } else {
        await OutboxEvent.updateOne({ _id: d._id }, { $inc: { attempts:1 }, $set: { lastError: 'publish_failed' } });
      }
    } catch(e) {
      await OutboxEvent.updateOne({ _id: d._id }, { $inc: { attempts:1 }, $set: { lastError: e.message } });
    }
  }
  if (success) metrics.outbox_published_total = (metrics.outbox_published_total||0)+success;
  return { drained: docs.length, published: success };
}

let stopFn = null;
function startOutboxLoop() {
  if (stopFn) return;
  try {
    const { startLeaderLoop } = require('./leaderElection');
    stopFn = startLeaderLoop('outbox', () => drainBatch().catch(()=>{}), parseInt(process.env.OUTBOX_DRAIN_INTERVAL_MS||'5000',10));
  } catch(_) {
    const h = setInterval(()=>drainBatch().catch(()=>{}), 5000); h.unref?.(); stopFn = () => clearInterval(h);
  }
}
function stopOutboxLoop() { if (stopFn) { try { stopFn(); } catch(_) {} stopFn = null; } }

module.exports = { enqueue, startOutboxLoop, stopOutboxLoop, drainBatch };