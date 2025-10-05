const mongoose = require('mongoose');

const GeoPoint = new mongoose.Schema({
  type: { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], index: '2dsphere' } // [lng, lat]
});

const OfferSchema = new mongoose.Schema({
  driver: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver', required: true },
  status: { type: String, enum: ['pending','accepted','declined','expired'], default: 'pending' },
  sentAt: { type: Date, default: Date.now },
  respondedAt: { type: Date },
  expiresAt: { type: Date }
}, { _id: false });

const RideSchema = new mongoose.Schema({
  rider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver' },
  pickup: { type: GeoPoint, required: true },
  dropoff: { type: GeoPoint, required: true },
  productType: { type: String, default: 'standard' },
  fare: { type: Number },
  // Pricing subdocument (optional) used for quotes and migrations
  pricing: {
    type: {
      version: { type: Number },
      quoteId: { type: String },
      components: { type: Object },
      quotedFare: { type: Number },
      signature: { type: String },
      migrationApplied: { type: Boolean },
      migrationError: { type: Object }
    },
    required: false
  },
  eta: { type: Number },
  status: { type: String, enum: ['searching','offer_pending','assigned','en_route_to_pickup','arrived_pickup','on_trip','completed','cancelled','expired'], default: 'searching' },
  matchedAt: { type: Date },
  acceptedAt: { type: Date },
  firstOfferAt: { type: Date },
  pickupArrivalAt: { type: Date },
  tripStartAt: { type: Date },
  completedAt: { type: Date },
  restoredAt: { type: Date }, // set when resurrected from archive for forensic purposes
  offers: { type: [OfferSchema], default: [] },
  cascadeConfig: {
    offerExpiryMs: { type: Number },
    maxOffers: { type: Number },
    searchRadiusKm: { type: Number },
    maxDrivers: { type: Number }
  },
  cancellation: {
    reason: String,
    actor: { type: String, enum: ['rider','driver','system'] }
  },
  audit: {
    type: [{
      from: String,
      to: String,
      at: { type: Date, default: Date.now },
      actor: { type: String, enum: ['rider','driver','system','internal','unknown'], default: 'unknown' },
      note: String
    }],
    default: []
  },
  adjustments: {
    type: [{
      type: { type: String, required: true },
      amount: { type: Number, required: true },
      currency: { type: String, default: 'NGN' },
      note: String,
      addedAt: { type: Date, default: Date.now },
      actor: { type: String, enum: ['system','driver','rider','support'], default: 'system' }
    }],
    default: []
  },
  finalFare: { type: Number }
}, { timestamps: true });

// Preserve manually supplied updatedAt on initial create (used in archival tests to simulate aged documents)
RideSchema.pre('save', function(next) {
  if (this.isNew && this._doc && this._doc.updatedAt instanceof Date) {
    this.updatedAt = this._doc.updatedAt;
    if (this.createdAt && this.createdAt > this._doc.updatedAt) {
      this.createdAt = this._doc.updatedAt;
    }
  }
  next();
});

// Post-save ensure manual updatedAt persisted (timestamps plugin may have overridden in pre-save phase order)
RideSchema.post('save', function(doc) {
  if (doc && doc.isNew && this._doc && this._doc.updatedAt instanceof Date) {
    const desired = this._doc.updatedAt;
    if (desired.getTime() < doc.updatedAt.getTime() - 5000) { // difference threshold
      doc.constructor.updateOne({ _id: doc._id }, { $set: { updatedAt: desired } }).catch(()=>{});
    }
  }
});

// Indexes for common query patterns
RideSchema.index({ rider: 1, createdAt: -1 });
RideSchema.index({ driver: 1, status: 1 });
RideSchema.index({ status: 1, updatedAt: -1 });
RideSchema.index({ 'pricing.quoteId': 1 });
RideSchema.index({ completedAt: 1 });

module.exports = mongoose.model('Ride', RideSchema);
