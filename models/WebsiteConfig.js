const mongoose = require('mongoose');

const websiteConfigSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
  restaurantName: {
    type: String,
    trim: true,
    maxlength: [120, 'Restaurant name cannot exceed 120 characters']
  },
  restaurantSlug: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    maxlength: [63, 'Restaurant slug cannot exceed 63 characters']
  },
  baseDomain: {
    type: String,
    trim: true,
    maxlength: [100, 'Base domain cannot exceed 100 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [20, 'Phone cannot exceed 20 characters']
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Email cannot exceed 120 characters']
  },
  address: {
    type: String,
    trim: true,
    maxlength: [300, 'Address cannot exceed 300 characters']
  },
  websiteStatus: {
    type: String,
    enum: {
      values: ['published', 'draft'],
      message: 'Website status must be published or draft'
    },
    default: 'draft'
  },
  hasDraft: { type: Boolean, default: false },
  websiteColors: {
    primary: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'], default: '#f29191' },
    secondary: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'], default: '#b1e5e6' },
    background: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'], default: '#ffffff' },
    text: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'], default: '#1f2937' }
  },
  draftWebsiteColors: {
    primary: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'] },
    secondary: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'] },
    background: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'] },
    text: { type: String, trim: true, maxlength: [20, 'Color code cannot exceed 20 characters'] }
  },
  publishedAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('WebsiteConfig', websiteConfigSchema);
