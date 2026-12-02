const mongoose = require('mongoose');

const featureSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Feature name is required'],
    trim: true,
    maxlength: [100, 'Feature name cannot exceed 100 characters']
  },
  key: {
    type: String,
    required: [true, 'Feature key is required'],
    unique: true,
    trim: true,
    maxlength: [50, 'Feature key cannot exceed 50 characters']
  },
  category: {
    type: String,
    enum: {
      values: ['QR', 'Website', 'Offers', 'Reviews', 'Other'],
      message: 'Invalid feature category'
    },
    required: [true, 'Feature category is required']
  },
  description: {
    type: String,
    required: [true, 'Feature description is required'],
    trim: true,
    maxlength: [500, 'Description cannot exceed 500 characters']
  },
  status: {
    type: String,
    enum: {
      values: ['Active', 'Inactive'],
      message: 'Status must be Active or Inactive'
    },
    default: 'Active'
  },
  displayOrder: {
    type: Number,
    default: 0,
    min: [0, 'Display order cannot be negative'],
    max: [100000, 'Display order cannot exceed 100,000']
  },
  packages: [{ type: String, trim: true, maxlength: [50, 'Package name cannot exceed 50 characters'] }]
}, { timestamps: true });

module.exports = mongoose.model('Feature', featureSchema);
