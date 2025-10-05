const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  // PII: name (direct), phone (direct), email (direct), passwordHash (credential)
  name: { type: String, required: true, default: 'User', metadata: { pii: 'direct_identifier' } },
  phone: { type: String, required: true, unique: true, metadata: { pii: 'direct_identifier' } },
  passwordHash: { type: String, metadata: { pii: 'credential' } },
  email: { type: String, metadata: { pii: 'direct_identifier', optional: true } },
  emailHash: { type: String, index: true, metadata: { pii: 'pseudonymous' } },
  paymentMethods: [{ type: Object }],
  walletBalance: { type: Number, default: 0 },
}, { timestamps: true, metadata: { piiAnnotated: true } });

module.exports = mongoose.model('User', UserSchema);
