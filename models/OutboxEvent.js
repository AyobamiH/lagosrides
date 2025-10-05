const mongoose = require('mongoose');

const OutboxEventSchema = new mongoose.Schema({
  event: { type: String, index: true },
  payload: { type: Object },
  createdAt: { type: Date, default: Date.now, index: true },
  publishedAt: { type: Date, index: true },
  attempts: { type: Number, default: 0 },
  lastError: { type: String }
}, { minimize: false, collection: 'OutboxEvents' });

OutboxEventSchema.index({ publishedAt: 1, createdAt: 1 });

module.exports = mongoose.model('OutboxEvent', OutboxEventSchema);