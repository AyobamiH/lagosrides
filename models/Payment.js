const mongoose = require('mongoose');

const PaymentSchema = new mongoose.Schema({
  rideId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ride', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  method: { type: String, enum: ['cash','card'], required: true },
  amount: { type: Number, required: true },
  currency: { type: String, default: 'NGN' },
  status: { type: String, enum: ['initiated','authorized','captured','refunded','failed','cancelled'], default: 'initiated' },
  idempotencyKey: { type: String, index: true },
  capturedAmount: { type: Number },
  refundedAmount: { type: Number, default: 0 },
  metadata: { type: Object },
  authorizedAt: { type: Date },
  capturedAt: { type: Date },
  failedAt: { type: Date },
  failureReason: { type: String }
  , captureIdempotency: { type: Object } // { key: { at, amount } }
  , refundIdempotency: { type: Object } // { key: { at, amount } }
}, { timestamps: true });

PaymentSchema.index({ rideId: 1 });
PaymentSchema.index({ userId: 1, createdAt: -1 });
PaymentSchema.index({ status: 1, updatedAt: -1 });

module.exports = mongoose.model('Payment', PaymentSchema);
