const mongoose = require('mongoose');

const cmsSectionSchema = new mongoose.Schema({
  sectionId: {
    type: String,
    required: [true, 'Section ID is required'],
    unique: true,
    trim: true,
    maxlength: [60, 'Section ID cannot exceed 60 characters']
  },
  type: {
    type: String,
    required: [true, 'Section type is required'],
    trim: true,
    maxlength: [60, 'Section type cannot exceed 60 characters']
  },
  title: {
    type: String,
    required: [true, 'Section title is required'],
    trim: true,
    maxlength: [150, 'Section title cannot exceed 150 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  enabled: { type: Boolean, default: true },
  order: {
    type: Number,
    default: 0,
    min: [0, 'Order cannot be negative'],
    max: [100000, 'Order cannot exceed 100,000']
  },
  content: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true });

module.exports = mongoose.model('CmsSection', cmsSectionSchema);
