const mongoose = require('mongoose');

const feedbackSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  role: { type: String },
  message: { type: String, required: true },
  userAgent: { type: String },
  requestId: { type: String },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

module.exports = mongoose.models.Feedback || mongoose.model('Feedback', feedbackSchema);
