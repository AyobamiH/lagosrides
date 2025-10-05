const mongoose = require('mongoose');

const RefreshTokenSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, refPath: 'userModel', required: true },
  userModel: { type: String, enum: ['User','Driver'], required: true },
  tokenHash: { type: String, required: true, index: true },
  // TTL handled via explicit schema.index below; avoid duplicate index definition warning
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date },
  replacedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'RefreshToken' },
  createdIp: { type: String },
  revokedIp: { type: String }
}, { timestamps: true });

// TTL index for automatic cleanup (MongoDB will remove after expiresAt)
try { RefreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); } catch(_) {}

module.exports = mongoose.model('RefreshToken', RefreshTokenSchema);