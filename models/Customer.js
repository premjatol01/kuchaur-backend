const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema({
  restaurantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Restaurant',
    required: true,
    index: true
  },
  mobile: {
    type: String,
    required: [true, 'Customer mobile number is required'],
    trim: true,
    maxlength: [20, 'Mobile number cannot exceed 20 characters'],
    index: true
  },
  isVerified: {
    type: Boolean,
    default: false,
    index: true
  },
  name: {
    type: String,
    trim: true,
    maxlength: [100, 'Customer name cannot exceed 100 characters'],
    default: ''
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Email cannot exceed 120 characters'],
    default: ''
  },
  totalVisits: {
    type: Number,
    default: 1,
    min: [0, 'Total visits cannot be negative']
  },
  totalSpend: {
    type: Number,
    default: 0,
    min: [0, 'Total spend cannot be negative'],
    max: [100000000, 'Total spend cannot exceed 100,000,000']
  },
  lastSessionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session'
  },
  sessions: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session'
  }],
  firstVisitAt: {
    type: Date,
    default: Date.now
  },
  lastVisitAt: {
    type: Date,
    default: Date.now
  },
  lastOrderAt: {
    type: Date
  },
  notes: {
    type: String,
    trim: true,
    maxlength: [1000, 'Customer notes cannot exceed 1000 characters'],
    default: ''
  },
  favorites: [{
    type: String,
    default: []
  }]
}, { timestamps: true });

// Ensure customer is unique per restaurant
customerSchema.index({ restaurantId: 1, mobile: 1 }, { unique: true });

module.exports = mongoose.model('Customer', customerSchema);
