const mongoose = require('mongoose');

/** One module switched on or off for one restaurant, whatever its plan says. */
const moduleExceptionSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  moduleKey: { type: String, required: true, trim: true },
  mode: { type: String, enum: { values: ['allow', 'block'], message: 'Choose allow or block' }, required: true },
  reason: { type: String, required: [true, 'Please write a reason'], trim: true, maxlength: [300, 'Reason cannot exceed 300 characters'] },
  until: { type: Date, default: null },
  createdBy: { type: String, trim: true, default: '' }
}, { timestamps: true });

moduleExceptionSchema.index({ restaurantId: 1, moduleKey: 1 }, { unique: true });

module.exports = mongoose.model('ModuleException', moduleExceptionSchema);
