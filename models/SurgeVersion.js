const mongoose = require('mongoose');

const SurgeCellSchema = new mongoose.Schema({
  latBin: { type: Number, required: true },
  lngBin: { type: Number, required: true },
  multiplier: { type: Number, required: true }
}, { _id: false });

const SurgeVersionSchema = new mongoose.Schema({
  version: { type: Number, required: true, unique: true, index: true },
  source: { type: String, enum: ['static','ml','ops','experiment'], default: 'static' },
  grid: { type: [SurgeCellSchema], default: [] },
  baseMultiplier: { type: Number, default: 1.0 },
  active: { type: Boolean, default: false },
  notes: { type: String },
  stats: {
    appliedCount: { type: Number, default: 0 },
    lastAppliedAt: { type: Date }
  }
}, { timestamps: true });

module.exports = mongoose.model('SurgeVersion', SurgeVersionSchema);