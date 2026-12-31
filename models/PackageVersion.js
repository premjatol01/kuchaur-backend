const mongoose = require('mongoose');

/** What a plan offered at one point in time. Written once per version and never edited. */
const packageVersionSchema = new mongoose.Schema({
  packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', required: true },
  version: { type: Number, required: true },
  name: String,
  description: String,
  maxTables: Number,
  features: [String],
  pricing: [{ _id: false, duration: String, durationDays: Number, durationDisplay: String, price: Number, isPopular: Boolean }],
  changedBy: { type: String, default: '' }
}, { timestamps: true });

packageVersionSchema.index({ packageId: 1, version: 1 }, { unique: true });

module.exports = mongoose.model('PackageVersion', packageVersionSchema);
