const mongoose = require('mongoose');

const qrTemplateSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Template name is required'],
    trim: true,
    maxlength: [100, 'Template name cannot exceed 100 characters']
  },
  imagePath: {
    type: String,
    required: [true, 'Image path is required'],
    maxlength: [2048, 'Image path cannot exceed 2048 characters']
  },
  
  // Coordinates based on percentage of image width/height (0-100)
  qrX: {
    type: Number,
    default: 0,
    min: [0, 'X coordinate cannot be negative'],
    max: [100, 'X coordinate cannot exceed 100%']
  },
  qrY: {
    type: Number,
    default: 0,
    min: [0, 'Y coordinate cannot be negative'],
    max: [100, 'Y coordinate cannot exceed 100%']
  },
  qrSize: {
    type: Number,
    default: 20,
    min: [1, 'QR size must be at least 1%'],
    max: [100, 'QR size cannot exceed 100%']
  },
  
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('QRTemplate', qrTemplateSchema);
