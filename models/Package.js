const mongoose = require('mongoose');

const packageSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Package name is required'],
    trim: true,
    maxlength: [100, 'Package name cannot exceed 100 characters']
  },
  description: {
    type: String,
    required: [true, 'Package description is required'],
    trim: true,
    maxlength: [1000, 'Package description cannot exceed 1000 characters']
  },
  maxTables: {
    type: Number,
    default: 15,
    min: [1, 'Maximum tables must be at least 1'],
    max: [10000, 'Maximum tables cannot exceed 10,000']
  },
  features: [{
    type: String,
    trim: true,
    maxlength: [100, 'Feature name cannot exceed 100 characters']
  }],
  pricing: [
    {
      duration: {
        type: String,
        required: true,
        trim: true,
        maxlength: [50, 'Duration cannot exceed 50 characters']
      },
      durationDays: {
        type: Number,
        required: true,
        min: [1, 'Duration days must be at least 1'],
        max: [3650, 'Duration days cannot exceed 3,650 (10 years)']
      },
      durationDisplay: {
        type: String,
        required: true,
        trim: true,
        maxlength: [50, 'Duration display cannot exceed 50 characters']
      },
      price: {
        type: Number,
        required: true,
        min: [0, 'Price cannot be negative'],
        max: [100000000, 'Price cannot exceed 100,000,000']
      },
      isPopular: { type: Boolean, default: false }
    }
  ],
  price: {
    type: Number,
    default: 0,
    min: [0, 'Price cannot be negative'],
    max: [100000000, 'Price cannot exceed 100,000,000']
  },
  status: {
    type: String,
    enum: {
      // draft: being prepared. active: on sale. inactive: retired, existing customers keep it.
      values: ['draft', 'active', 'inactive'],
      message: 'Status must be draft, active or inactive'
    },
    default: 'active'
  },
  // Free trial plan: one per restaurant, no payment.
  isTrial: { type: Boolean, default: undefined },
  // Goes up when the terms of a plan that is in use change. Older customers keep their version.
  version: { type: Number, default: 1 },
  // Set on a plan made for one restaurant only. Hidden from everyone else.
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null }
}, { timestamps: true });

module.exports = mongoose.model('Package', packageSchema);
