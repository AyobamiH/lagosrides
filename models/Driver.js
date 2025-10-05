const mongoose = require('mongoose');

const GeoPoint = new mongoose.Schema({
  type: { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], index: '2dsphere' } // [lng, lat]
});

const DriverSchema = new mongoose.Schema({
  name: { type: String, required: true, metadata: { pii: 'direct_identifier' } },
  phone: { type: String, required: true, unique: true, metadata: { pii: 'direct_identifier' } },
  passwordHash: { type: String, metadata: { pii: 'credential' } },
  vehicle: { type: Object },
  productTypes: [{ type: String }],
  location: { type: GeoPoint, index: '2dsphere' },
  isAvailable: { type: Boolean, default: true },
  rating: { type: Number, default: 5.0 },
  lastActiveAt: { type: Date, default: () => new Date() },
  kycStatus: { type: String, enum: ['pending','approved','rejected'], default: 'pending' },
  documents: [{
    type: { type: String },
    url: String,
    verified: { type: Boolean, default: false },
    uploadedAt: { type: Date, default: () => new Date() }
  }],
  onboardingAt: { type: Date },
  verifiedAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('Driver', DriverSchema);
