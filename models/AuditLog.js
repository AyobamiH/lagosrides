const mongoose = require('mongoose');

const AuditLogSchema = new mongoose.Schema({
  ts: { type: Date, default: Date.now, index: true },
  actorType: { type: String, index: true },
  actorId: { type: String, index: true },
  action: { type: String, required: true, index: true },
  entityType: { type: String, index: true },
  entityId: { type: String, index: true },
  correlationId: { type: String, index: true },
  meta: { type: Object },
}, { minimize: true, versionKey: false });

AuditLogSchema.index({ action:1, ts:-1 });
AuditLogSchema.index({ entityType:1, entityId:1, ts:-1 });

module.exports = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);
