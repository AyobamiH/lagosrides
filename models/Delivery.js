const mongoose = require('mongoose');

const GeoPoint = new mongoose.Schema({
  type: { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], index: '2dsphere' }
});

const DeliverySchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  pickup: { type: GeoPoint, required: true },
  dropoff: { type: GeoPoint, required: true },
  packageType: { type: String, enum: ['small','medium','large','fragile'], default: 'small' },
  instructions: { type: String },
  status: { type: String, enum: ['requested','matching','assigned','in_transit','delivered','cancelled'], default: 'requested' },
  assignedDriver: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver' },
  matchedAt: { type: Date },
  completedAt: { type: Date },
  pricing: { type: Object },
  cancellation: {
    reason: String,
    actor: { type: String, enum: ['sender','system','support','driver'] }
  },
  audit: {
    type: [{
      from: String,
      to: String,
      at: { type: Date, default: Date.now },
      actor: { type: String },
      note: String
    }],
    default: []
  },
  integrity: {
    hash: { type: String },
    algo: { type: String, default: 'sha256' },
    version: { type: Number, default: 1 }
  }
}, { timestamps: true });

module.exports = mongoose.model('Delivery', DeliverySchema);
