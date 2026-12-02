const mongoose = require('mongoose');

const customerReviewSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
  tableName: {
    type: String,
    trim: true,
    maxlength: [50, 'Table name cannot exceed 50 characters'],
    default: ''
  },
  sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Session' },
  customerName: {
    type: String,
    trim: true,
    maxlength: [100, 'Customer name cannot exceed 100 characters'],
    default: ''
  },
  customerMobile: {
    type: String,
    required: [true, 'Customer mobile number is required'],
    trim: true,
    maxlength: [20, 'Customer mobile cannot exceed 20 characters'],
    index: true
  },
  rating: {
    type: Number,
    min: [1, 'Rating must be at least 1 star'],
    max: [5, 'Rating cannot exceed 5 stars'],
    required: [true, 'Rating is required']
  },
  comment: {
    type: String,
    trim: true,
    maxlength: [1000, 'Review comment cannot exceed 1000 characters'],
    default: ''
  },
  status: {
    type: String,
    enum: {
      values: ['pending', 'accepted', 'rejected'],
      message: 'Status must be pending, accepted, or rejected'
    },
    default: 'pending',
    index: true
  },
  selectedForPortfolio: {
    type: Boolean,
    default: false,
    index: true
  },
  submittedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('CustomerReview', customerReviewSchema);
