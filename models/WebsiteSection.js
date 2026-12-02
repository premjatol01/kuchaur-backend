const mongoose = require('mongoose');

const websiteSectionSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  sectionId: {
    type: String,
    trim: true,
    maxlength: [50, 'Section ID cannot exceed 50 characters']
  },
  type: {
    type: String,
    trim: true,
    maxlength: [50, 'Section type cannot exceed 50 characters']
  },
  title: {
    type: String,
    trim: true,
    maxlength: [150, 'Section title cannot exceed 150 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Section description cannot exceed 1000 characters']
  },
  enabled: { type: Boolean, default: true },
  order: {
    type: Number,
    min: [0, 'Order cannot be negative'],
    max: [10000, 'Order cannot exceed 10,000']
  },
  content: { type: mongoose.Schema.Types.Mixed },
  draftContent: { type: mongoose.Schema.Types.Mixed, default: null },
  draftEnabled: { type: Boolean, default: null }
});

module.exports = mongoose.model('WebsiteSection', websiteSectionSchema);
