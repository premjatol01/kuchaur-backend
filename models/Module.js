const mongoose = require('mongoose');

const moduleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 50 },
  name: { type: String, required: [true, 'Module name is required'], trim: true, maxlength: [80, 'Module name cannot exceed 80 characters'] },
  description: { type: String, trim: true, maxlength: [300, 'Description cannot exceed 300 characters'], default: '' },
  group: { type: String, trim: true, maxlength: 60, default: 'Other' },
  sort: { type: Number, default: 0 },
  // Switched off for every restaurant while something is being fixed.
  maintenance: { type: Boolean, default: false },
  maintenanceNote: { type: String, trim: true, maxlength: [300, 'Note cannot exceed 300 characters'], default: '' }
}, { timestamps: true });

module.exports = mongoose.model('Module', moduleSchema);
