const mongoose = require('mongoose');

const cmsReviewSchema = new mongoose.Schema({
  reviewer: {
    type: String,
    required: [true, 'Reviewer name is required'],
    trim: true,
    maxlength: [100, 'Reviewer name cannot exceed 100 characters']
  },
  content: {
    type: String,
    required: [true, 'Review content is required'],
    trim: true,
    maxlength: [2000, 'Review content cannot exceed 2000 characters']
  },
  rating: {
    type: Number,
    min: [1, 'Rating must be at least 1 star'],
    max: [5, 'Rating cannot exceed 5 stars']
  },
  status: {
    type: String,
    enum: {
      values: ['published', 'draft'],
      message: 'Status must be published or draft'
    },
    default: 'draft'
  },
  order: {
    type: Number,
    min: [0, 'Order cannot be negative'],
    max: [100000, 'Order cannot exceed 100,000']
  },
  date: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('CmsReview', cmsReviewSchema);
