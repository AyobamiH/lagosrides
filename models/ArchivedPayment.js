const mongoose = require('mongoose');

const ArchivedPaymentSchema = new mongoose.Schema({
  paymentId: { type: mongoose.Schema.Types.ObjectId, index: true },
  archivedAt: { type: Date, default: Date.now, index: true },
  status: { type: String },
  amount: { type: Number },
  currency: { type: String },
  capturedAmount: { type: Number },
  refundedAmount: { type: Number },
  updatedAt: { type: Date },
  data: { type: Object },
  integrityHash: { type: String, index: true },
  integrityAlgo: { type: String, default: 'sha256' },
  integrityVersion: { type: Number, default: 1 },
  canonicalVersion: { type: Number, default: 1 },
  quarantined: { type: Boolean, default: false },
  // PII & redaction metadata (v2+)
  piiFields: { type: [String], default: [] }, // list of field paths in data considered PII
  redacted: { type: Boolean, default: false }, // whether snapshot was redacted at archive time
  redactionVersion: { type: Number, default: 0 }
}, { timestamps: false });

module.exports = mongoose.model('ArchivedPayment', ArchivedPaymentSchema);