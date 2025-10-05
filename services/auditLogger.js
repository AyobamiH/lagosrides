const logger = require('./logger');
let AuditLog = null; try { AuditLog = require('../models/AuditLog'); } catch(_) {}
function audit({ actorType='system', actorId=null, action, entityType=null, entityId=null, meta={} }) {
  if (!action) return;
  let correlationId = null; try { const { getContext } = require('./requestContext'); correlationId = getContext().requestId || null; } catch(_) {}
  const entry = { actorType, actorId, action, entityType, entityId, meta, correlationId };
  try { AuditLog && AuditLog.create(entry).catch(()=>{}); } catch(_) {}
  try { logger.info('audit_event', { action, actorType, actorId, entityType, entityId }); } catch(_) {}
}
module.exports = { audit };
