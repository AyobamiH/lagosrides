// Production-capable pluggable external event bus abstraction
// Features:
//  - Adapters: memory, console, kafka, nats
//  - Buffering + retry with exponential backoff while disconnected
//  - Tracing context propagation (traceparent header if available)
//  - Basic metrics (counters & gauges surfaced via metrics exporter)
//  - Health/status inspection
//  - Graceful shutdown flush (best-effort)

const { randomUUID } = require('crypto');
let adapter = null;
let configRef = { type: 'memory' };
let ready = false;
let connecting = false;
const buffer = [];
let dropping = false;
const MAX_BUFFER = parseInt(process.env.EVENT_BUS_BUFFER_MAX || '1000', 10);
const MAX_PUBLISH_ATTEMPTS = parseInt(process.env.EVENT_BUS_MAX_PUBLISH_ATTEMPTS || '8', 10); // inclusive
const DLQ_MAX = parseInt(process.env.EVENT_BUS_DLQ_MAX || '500', 10);
const ENABLE_CONSUMER = /true/i.test(process.env.EVENT_BUS_ENABLE_CONSUMER || 'false');
const CONSUMER_IDEMP_TTL_MS = parseInt(process.env.EVENT_BUS_CONSUMER_IDEMP_TTL_MS || '600000', 10);
const consumers = new Map(); // eventName -> Set<handler>
const dlq = []; // dead letter queue envelopes
const DLQ_ENCRYPT_SECRET = process.env.EVENT_BUS_DLQ_ENCRYPT_SECRET || null;
const crypto = require('crypto');

function redactSensitive(obj){
  if (!obj || typeof obj !== 'object') return obj;
  const clone = Array.isArray(obj)? [] : {};
  for (const k of Object.keys(obj)) {
    if (/pass(word)?|token|secret|phone/i.test(k)) { clone[k] = '[REDACTED]'; continue; }
    const v = obj[k];
    clone[k] = (v && typeof v === 'object') ? redactSensitive(v) : v;
  }
  return clone;
}

function encryptIfNeeded(envelope){
  if (!DLQ_ENCRYPT_SECRET) return envelope;
  try {
    const iv = crypto.randomBytes(12);
    const key = crypto.createHash('sha256').update(DLQ_ENCRYPT_SECRET).digest();
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const serialized = Buffer.from(JSON.stringify(envelope));
    const enc = Buffer.concat([cipher.update(serialized), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { _enc:true, iv: iv.toString('base64'), tag: tag.toString('base64'), data: enc.toString('base64'), event: envelope.event, id: envelope.id, ts: envelope.ts, reason: envelope.meta?.dlqReason };
  } catch(_) { return envelope; }
}

function decryptIfNeeded(stored){
  if (!stored || !stored._enc || !DLQ_ENCRYPT_SECRET) return stored;
  try {
    const key = crypto.createHash('sha256').update(DLQ_ENCRYPT_SECRET).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(stored.iv,'base64'));
    decipher.setAuthTag(Buffer.from(stored.tag,'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(stored.data,'base64')), decipher.final()]);
    return JSON.parse(dec.toString());
  } catch(_) { return stored; }
}
let dlqPersistModel = null;
// DLQ persistence schema (durable) with indexes to support audit & lifecycle
if (/true/i.test(process.env.EVENT_BUS_DLQ_PERSIST || 'false')) {
  try {
    const mongoose = require('mongoose');
    const schema = new mongoose.Schema({
      envelope: Object,
      reason: { type: String, index: true },
      event: { type: String, index: true },
      correlationId: { type: String, index: true },
      createdAt: { type: Date, default: Date.now, index: true },
      requeueCount: { type: Number, default:0 },
      lastRequeuedAt: Date,
      archived: { type: Boolean, default: false, index: true },
      deleted: { type: Boolean, default: false, index: true }
    }, { collection: 'EventBusDLQ', minimize: false });
    schema.index({ createdAt: 1 });
    schema.index({ event: 1, createdAt: -1 });
    dlqPersistModel = mongoose.models.EventBusDLQ || mongoose.model('EventBusDLQ', schema);
  } catch(_) {}
}
// Consumer idempotency tracking
const processedIds = new Map(); // id -> expiresAt
setInterval(() => { const now = Date.now(); for (const [id, exp] of processedIds.entries()) if (exp <= now) processedIds.delete(id); }, Math.min(30000, CONSUMER_IDEMP_TTL_MS)).unref();

// Metrics (incremented locally; metrics.js may read them via require)
const metrics = require('./metrics');
metrics.event_bus_published_total = metrics.event_bus_published_total || 0;
metrics.event_bus_failed_total = metrics.event_bus_failed_total || 0;
metrics.event_bus_buffer_dropped_total = metrics.event_bus_buffer_dropped_total || 0;
metrics.event_bus_buffer_size = metrics.event_bus_buffer_size || 0;
metrics.event_bus_connect_attempts_total = metrics.event_bus_connect_attempts_total || 0;
metrics.event_bus_connected = metrics.event_bus_connected || 0; // gauge-like (0/1)
metrics.event_bus_publish_retries_total = metrics.event_bus_publish_retries_total || 0;
metrics.event_bus_dlq_total = metrics.event_bus_dlq_total || 0;
metrics.event_bus_dlq_size = metrics.event_bus_dlq_size || 0;
metrics.event_bus_consumer_errors_total = metrics.event_bus_consumer_errors_total || 0;
metrics.event_bus_consumer_processed_total = metrics.event_bus_consumer_processed_total || 0;
metrics.event_bus_dlq_requeued_total = metrics.event_bus_dlq_requeued_total || 0;
metrics.event_bus_consumer_idempotent_skip_total = metrics.event_bus_consumer_idempotent_skip_total || 0;
metrics.event_bus_inbound_total = metrics.event_bus_inbound_total || 0;
metrics.event_bus_dlq_persist_write_errors_total = metrics.event_bus_dlq_persist_write_errors_total || 0;
metrics.event_bus_dlq_persist_archived_total = metrics.event_bus_dlq_persist_archived_total || 0;
metrics.event_bus_dlq_persist_purged_total = metrics.event_bus_dlq_persist_purged_total || 0;

function traceHeaders() {
  try {
    const { context, trace, propagation } = require('@opentelemetry/api');
    const span = trace.getActiveSpan();
    if (!span) return {};
    const carrier = {};
    propagation.inject(context.active(), carrier);
    return carrier; // may contain traceparent
  } catch { return {}; }
}

function buildEnvelope(event, payload) {
  const now = Date.now();
  let correlationId = null;
  try { const { getContext } = require('./requestContext'); correlationId = getContext().requestId || null; } catch(_) {}
  if (payload && typeof payload === 'object' && !payload.correlationId && correlationId) {
    try { payload.correlationId = correlationId; } catch(_) {}
  }
  return {
    id: randomUUID(),
    ts: now,
    event,
    payload,
    meta: {
      version: 1,
      trace: traceHeaders(),
      attempted: 0,
      correlationId
    }
  };
}

async function ensureConnectKafka(kafkaCfg) {
  if (adapter?.type === 'kafka' && ready) return;
  if (connecting) return;
  connecting = true;
  metrics.event_bus_connect_attempts_total++;
  try {
    const { Kafka } = require('kafkajs');
    const client = new Kafka({ clientId: kafkaCfg.clientId || 'ride-hailing', brokers: kafkaCfg.brokers });
    const producer = client.producer({ allowAutoTopicCreation: true });
    await producer.connect();
    adapter = { type: 'kafka', producer, topic: kafkaCfg.topic || 'domain-events' };
    ready = true;
    metrics.event_bus_connected = 1;
  } catch (e) {
    ready = false;
    metrics.event_bus_connected = 0;
  } finally { connecting = false; }
}

async function ensureConnectNats(natsCfg) {
  if (adapter?.type === 'nats' && ready) return;
  if (connecting) return;
  connecting = true;
  metrics.event_bus_connect_attempts_total++;
  try {
    const { connect } = require('nats');
    const nc = await connect({ servers: natsCfg.servers });
    adapter = { type: 'nats', nc, subjectPrefix: natsCfg.subjectPrefix || '' };
    ready = true;
    metrics.event_bus_connected = 1;
  } catch (e) {
    ready = false;
    metrics.event_bus_connected = 0;
  } finally { connecting = false; }
}

function configureEventBus(opts = {}) {
  const type = opts.type || process.env.EVENT_BUS_TYPE || 'memory';
  configRef = { ...opts, type };
  if (type === 'console') {
    adapter = { type: 'console' };
    ready = true;
    metrics.event_bus_connected = 1;
  } else if (type === 'memory') {
    adapter = { type: 'memory' };
    ready = true;
    metrics.event_bus_connected = 1;
  } else if (type === 'kafka') {
    adapter = { type: 'kafka', producer: null };
    ready = false;
    ensureConnectKafka({
      clientId: opts.kafka?.clientId || process.env.KAFKA_CLIENT_ID || 'ride-hailing',
      brokers: (opts.kafka?.brokers || process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
      topic: opts.kafka?.topic || process.env.KAFKA_TOPIC || 'domain-events'
    });
  } else if (type === 'nats') {
    adapter = { type: 'nats', nc: null };
    ready = false;
    ensureConnectNats({
      servers: (opts.nats?.servers || process.env.NATS_SERVERS || process.env.NATS_URL || 'nats://localhost:4222').split(','),
      subjectPrefix: opts.nats?.subjectPrefix || process.env.NATS_SUBJECT_PREFIX || ''
    });
  } else {
    adapter = { type: 'memory' };
    ready = true;
    metrics.event_bus_connected = 1;
  }
}

async function flushBuffer() {
  if (!ready || !buffer.length) return;
  // Attempt draining in FIFO order; if a publish fails we stop to preserve ordering semantics
  while (buffer.length) {
    const env = buffer[0];
    const ok = await sendEnvelope(env).catch(() => false);
    if (!ok) {
      env.meta.attempted += 1;
      metrics.event_bus_publish_retries_total += 1;
      if (env.meta.attempted >= MAX_PUBLISH_ATTEMPTS) {
        // move to DLQ
        buffer.shift();
        pushDlq(env, 'max_attempts');
        continue; // continue draining remaining messages
      }
      break; // stop draining to preserve ordering for remaining items
    }
    buffer.shift();
    metrics.event_bus_buffer_size = buffer.length;
  }
}

async function sendEnvelope(envelope) {
  if (!adapter) configureEventBus(configRef);
  if (!ready || adapter.type === 'kafka' && !adapter.producer || adapter.type === 'nats' && !adapter.nc) {
    return false;
  }
  try {
    const start = Date.now();
    if (adapter.type === 'console') {
      // eslint-disable-next-line no-console
  try { require('./logger').info('event_bus_envelope', { event: envelope.event, id: envelope.id }); } catch(_) {}
    } else if (adapter.type === 'memory') {
      // no-op
    } else if (adapter.type === 'kafka') {
      await adapter.producer.send({ topic: adapter.topic, messages:[{ key: envelope.event, value: JSON.stringify(envelope), headers: envelope.meta.trace }] });
    } else if (adapter.type === 'nats') {
      const subj = `${adapter.subjectPrefix}${envelope.event}`;
      adapter.nc.publish(subj, Buffer.from(JSON.stringify(envelope)));
    }
  metrics.event_bus_published_total += 1;
  try { require('./metricsRegistry').bridgeEventBusPublishLatency(Date.now() - start); } catch(_) {}
    try { require('./metrics').recordEventBusPublishLatency(Date.now() - start); } catch(_) {}
    return true;
  } catch (e) {
    metrics.event_bus_failed_total += 1;
    return false;
  }
}

function pushDlq(env, reason) {
  env.meta.dlqReason = reason;
  try { if (!env.meta.correlationId) { const { getContext } = require('./requestContext'); env.meta.correlationId = getContext().requestId || null; } } catch(_) {}
  env.payload = redactSensitive(env.payload);
  const stored = encryptIfNeeded(env);
  if (dlq.length >= DLQ_MAX) dlq.shift();
  dlq.push(stored);
  metrics.event_bus_dlq_total += 1;
  metrics.event_bus_dlq_size = dlq.length;
  if (dlqPersistModel) {
    try {
      dlqPersistModel.create({ envelope: stored, reason, event: env.event, correlationId: env.meta?.correlationId });
    } catch(e) { metrics.event_bus_dlq_persist_write_errors_total += 1; }
  }
}

async function publish(event, payload) {
  const envelope = buildEnvelope(event, payload);
  // Attempt immediate publish
  const ok = await sendEnvelope(envelope);
  if (ok) return { queued:false, id: envelope.id };
  // Buffer if capacity permits
  if (buffer.length >= MAX_BUFFER) {
    metrics.event_bus_buffer_dropped_total += 1;
    dropping = true;
    return { queued:false, dropped:true };
  }
  buffer.push(envelope);
  metrics.event_bus_buffer_size = buffer.length;
  // Schedule a retry flush with backoff
  setTimeout(() => {
    flushBuffer().catch(()=>{});
  }, computeBackoff(envelope.meta.attempted));
  return { queued:true, id: envelope.id };
}

function computeBackoff(attempt) {
  const base = 50;
  const max = 5000;
  const expo = base * Math.pow(2, attempt);
  const capped = Math.min(max, expo);
  const jitter = Math.random() * 0.3 * capped; // 0-30% jitter
  return Math.floor(capped - jitter);
}

function status() {
  return {
    type: adapter?.type || 'unknown',
    ready,
    buffer: buffer.length,
    maxBuffer: MAX_BUFFER,
    dropping,
    connected: metrics.event_bus_connected === 1,
    dlqSize: dlq.length,
    maxPublishAttempts: MAX_PUBLISH_ATTEMPTS,
    consumerEnabled: ENABLE_CONSUMER
  };
}

// Consumer Abstraction (Inbound Events)
// registerConsumer('ride.completed', async (envelope) => { ... })
function registerConsumer(eventName, handler) {
  if (!consumers.has(eventName)) consumers.set(eventName, new Set());
  consumers.get(eventName).add(handler);
  return () => consumers.get(eventName)?.delete(handler);
}

// simulate inbound processing (for external adapters, future: invoked by adapter-specific consumer loop)
async function processInbound(envelope) {
  metrics.event_bus_inbound_total += 1;
  if (processedIds.has(envelope.id)) { metrics.event_bus_consumer_idempotent_skip_total += 1; return { processed:false, skipped:true }; }
  const set = consumers.get(envelope.event);
  if (!set || !set.size) return { processed:false };
  for (const h of Array.from(set)) {
    try {
      await h(envelope);
      metrics.event_bus_consumer_processed_total += 1;
    } catch (e) {
      metrics.event_bus_consumer_errors_total += 1;
    }
  }
  processedIds.set(envelope.id, Date.now() + CONSUMER_IDEMP_TTL_MS);
  return { processed:true };
}

function getDlq() { return dlq.map(decryptIfNeeded); }

// Durable DLQ query (pagination, filters)
async function queryPersistedDlq({ limit = 50, afterId = null, event = null, reason = null, correlationId = null, olderThanDays = null } = {}) {
  if (!dlqPersistModel) return { items: [], next: null, total: 0 };
  const q = { deleted: { $ne: true } };
  if (event) q.event = event;
  if (reason) q.reason = reason;
  if (correlationId) q.correlationId = correlationId;
  if (olderThanDays) { const d = new Date(Date.now() - olderThanDays*86400000); q.createdAt = { $lt: d }; }
  if (afterId) q._id = { $lt: afterId }; // simple seek pagination descending
  const items = await dlqPersistModel.find(q).sort({ _id: -1 }).limit(limit+1).lean();
  const next = items.length > limit ? items[limit - 1]._id : null;
  const slice = items.slice(0, limit).map(r => ({ id: r.envelope?.id, event: r.event, reason: r.reason, correlationId: r.correlationId, createdAt: r.createdAt, requeueCount: r.requeueCount, lastRequeuedAt: r.lastRequeuedAt, archived: r.archived, deleted: r.deleted }));
  const total = await dlqPersistModel.countDocuments({ deleted: { $ne: true } });
  return { items: slice, next };
}

async function getPersistedDlqEnvelope(id) {
  if (!dlqPersistModel) return null;
  const doc = await dlqPersistModel.findOne({ 'envelope.id': id, deleted: { $ne: true } }).lean();
  if (!doc) return null;
  return decryptIfNeeded(doc.envelope);
}

async function archivePersistedDlq(ids) {
  if (!dlqPersistModel) return { archived: 0 };
  if (ids === 'all') {
    const r = await dlqPersistModel.updateMany({ archived: { $ne: true }, deleted: { $ne: true } }, { $set: { archived: true } });
    metrics.event_bus_dlq_persist_archived_total += r.modifiedCount || 0;
    return { archived: r.modifiedCount || 0 };
  }
  if (!Array.isArray(ids) || !ids.length) return { archived: 0 };
  const r = await dlqPersistModel.updateMany({ 'envelope.id': { $in: ids }, archived: { $ne: true } }, { $set: { archived: true } });
  metrics.event_bus_dlq_persist_archived_total += r.modifiedCount || 0;
  return { archived: r.modifiedCount || 0 };
}

async function purgePersistedDlq({ olderThanDays = null, onlyArchived = false } = {}) {
  if (!dlqPersistModel) return { purged: 0 };
  const q = { deleted: { $ne: true } };
  if (onlyArchived) q.archived = true;
  if (olderThanDays) { const d = new Date(Date.now() - olderThanDays*86400000); q.createdAt = { $lt: d }; }
  const r = await dlqPersistModel.updateMany(q, { $set: { deleted: true } });
  metrics.event_bus_dlq_persist_purged_total += r.modifiedCount || 0;
  return { purged: r.modifiedCount || 0 };
}

async function exportPersistedDlq({ limit = 1000 } = {}) {
  if (!dlqPersistModel) return [];
  const docs = await dlqPersistModel.find({ deleted: { $ne: true } }).sort({ _id: -1 }).limit(limit).lean();
  return docs.map(d => ({
    id: d.envelope?.id,
    event: d.event,
    reason: d.reason,
    correlationId: d.correlationId,
    createdAt: d.createdAt,
    requeueCount: d.requeueCount,
    lastRequeuedAt: d.lastRequeuedAt
  }));
}

async function requeueDlq(ids) {
  let startSpanFn; try { ({ startSpan: startSpanFn } = require('../services/tracing')); } catch(_) {}
  if (startSpanFn) return startSpanFn('eventbus.dlq.requeue', async () => requeue(ids));
  return requeue(ids);
  async function requeue(ids) {
  let targets;
  if (!ids || ids === 'all') targets = [...dlq]; else targets = dlq.filter(e => ids.includes(e.id));
  const remain = dlq.filter(e => !targets.includes(e));
  for (const env of targets) { env.meta.attempted = 0; delete env.meta.dlqReason; buffer.push(env); metrics.event_bus_dlq_requeued_total += 1; if (dlqPersistModel) { try { await dlqPersistModel.updateOne({ 'envelope.id': env.id }, { $inc: { requeueCount:1 }, lastRequeuedAt: new Date() }); } catch(_) {} } }
  dlq.length = 0; for (const e of remain) dlq.push(e); metrics.event_bus_dlq_size = dlq.length; flushBuffer().catch(()=>{});
  return { requeued: targets.length, remaining: dlq.length };
  }
}

async function startInboundConsumers() {
  if (!ENABLE_CONSUMER) return;
  try {
    if (adapter?.type === 'kafka' && ready && !adapter._consumerStarted) {
      const { Kafka } = require('kafkajs');
      const client = new Kafka({ clientId: (configRef.kafka?.clientId || process.env.KAFKA_CLIENT_ID || 'ride-hailing') + '-consumer', brokers: (configRef.kafka?.brokers || process.env.KAFKA_BROKERS || 'localhost:9092').split(',') });
      const consumer = client.consumer({ groupId: process.env.EVENT_BUS_CONSUMER_GROUP || 'ride-hailing-group' });
      await consumer.connect();
      const topic = configRef.kafka?.topic || process.env.KAFKA_TOPIC || 'domain-events';
      await consumer.subscribe({ topic, fromBeginning: false });
      await consumer.run({ eachMessage: async ({ message }) => { try { const env = JSON.parse(message.value.toString()); if (!env.id) env.id = message.key?.toString() || randomUUID(); processInbound(env).catch(()=>{}); } catch(_) {} } });
      adapter._consumerStarted = true;
    } else if (adapter?.type === 'nats' && ready && !adapter._consumerStarted) {
      const subj = (adapter.subjectPrefix || '') + (process.env.NATS_CONSUME_WILDCARD || '>');
      const sub = adapter.nc.subscribe(subj);
      (async () => { for await (const m of sub) { try { const env = JSON.parse(Buffer.from(m.data).toString()); if (!env.id) env.id = randomUUID(); processInbound(env).catch(()=>{}); } catch(_) {} } })();
      adapter._consumerStarted = true;
    }
  } catch(_) {}
}

setInterval(() => { startInboundConsumers().catch(()=>{}); }, 5000).unref();

// Periodic flush loop (lightweight)
setInterval(() => { flushBuffer().catch(()=>{}); }, 2000).unref();

// Auto-configure at import if env present
configureEventBus({});

module.exports = { configureEventBus, publish, status, flushBuffer, registerConsumer, processInbound, getDlq, requeueDlq, queryPersistedDlq, getPersistedDlqEnvelope, archivePersistedDlq, purgePersistedDlq, exportPersistedDlq };
