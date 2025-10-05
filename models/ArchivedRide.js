const mongoose = require('mongoose');

// ArchivedRide stores a snapshot of a historical ride document that was
// completed / cancelled / expired past the active retention window.
// We keep the original _id for traceability but store it as rideId,
// allowing the active Ride collection to drop the original.
// Index updatedAt for time-based purging of very old archives (optional future step).

const ArchivedRideSchema = new mongoose.Schema({
  rideId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  archivedAt: { type: Date, default: Date.now, index: true },
  data: { type: Object, required: true },
  status: { type: String, index: true },
  completedAt: { type: Date, index: true },
  updatedAt: { type: Date, index: true },
  integrityHash: { type: String, index: true }, // sha256 over canonical JSON snapshot
  integrityAlgo: { type: String, default: 'sha256', index: true },
  // Default integrityVersion now 2 (v2 canonical snapshot with explicit minimization & stable stringify)
  integrityVersion: { type: Number, default: 2, index: true },
  canonicalVersion: { type: Number, default: 1 }, // version of stable canonicalization logic
  quarantined: { type: Boolean, default: false, index: true },
  quarantinedAt: { type: Date },
  quarantineReason: { type: String },
  piiFields: { type: [String], default: [] },
  redacted: { type: Boolean, default: false },
  redactionVersion: { type: Number, default: 0 }
}, { strict: true });

module.exports = mongoose.model('ArchivedRide', ArchivedRideSchema);
