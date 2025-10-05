const mongoose = require('mongoose');

const ArchivedDeliverySchema = new mongoose.Schema({
  deliveryId: { type: mongoose.Schema.Types.ObjectId, index: true },
  archivedAt: { type: Date, default: Date.now, index: true },
  status: { type: String },
  completedAt: { type: Date },
  updatedAt: { type: Date },
  data: { type: Object },
  integrityHash: { type: String, index: true }, // sha256 over canonical JSON snapshot
  integrityAlgo: { type: String, default: 'sha256' },
  integrityVersion: { type: Number, default: 1 },
  canonicalVersion: { type: Number, default: 1 },
  quarantined: { type: Boolean, default: false },
  // PII & redaction metadata (v2+)
  piiFields: { type: [String], default: [] },
  redacted: { type: Boolean, default: false },
  redactionVersion: { type: Number, default: 0 }
}, { timestamps: false });

module.exports = mongoose.model('ArchivedDelivery', ArchivedDeliverySchema);
