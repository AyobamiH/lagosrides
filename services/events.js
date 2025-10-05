// Lightweight domain event bus abstraction
// Allows swapping in message broker later without changing emit sites.
// API: domainEvents.emit(eventName, payload) and domainEvents.on(eventName, handler)

const listeners = new Map();
function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}
async function emit(event, payload) {
  try {
    const { getContext } = require('./requestContext');
    const ctx = getContext();
    if (payload && typeof payload === 'object') {
      if (!payload._trace) {
        payload._trace = { requestId: ctx.requestId || null, emittedAt: new Date().toISOString() };
      } else if (!payload._trace.requestId) {
        payload._trace.requestId = ctx.requestId || null;
      }
      if (!payload.correlationId) payload.correlationId = ctx.requestId || null;
      if (ctx.userId && !payload.userId) payload.userId = ctx.userId;
    }
  } catch(_) {}
  // Emit a structured log per domain event (correlation aware) with guard against cardinality explosion
  try {
    const logger = require('./logger');
    const metrics = require('./metrics');
    metrics.domain_events_emitted_total = (metrics.domain_events_emitted_total||0)+1;
    const safePayload = payload && typeof payload === 'object' ? Object.keys(payload).slice(0,12).reduce((acc,k)=>{ acc[k]=payload[k]; return acc; },{}) : payload;
    logger.info('domain_event_emit', { event, keys: safePayload && typeof safePayload==='object'? Object.keys(safePayload):[], correlationId: safePayload?.correlationId || safePayload?._trace?.requestId || null });
  } catch(_) {}
  const set = listeners.get(event);
  if (set) {
    for (const h of Array.from(set)) {
      try { h(payload); } catch (e) { /* swallow */ }
    }
  }
  try {
    // Durable enqueue first if configured (external modes). Best-effort.
    if (/^(kafka|nats|console)$/i.test(process.env.EVENT_BUS_TYPE || 'memory')) {
      try { require('./outbox').enqueue(event, payload); } catch(_) {}
    }
    const { publish } = require('./eventBus'); await publish(event, payload);
  } catch(_) {}
}
module.exports = { domainEvents: { on, emit }, emitDomainEvent: emit };