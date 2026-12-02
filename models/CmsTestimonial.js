const mongoose = require('mongoose');

const cmsTestimonialSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  role: {
    type: String,
    trim: true,
    maxlength: [100, 'Role cannot exceed 100 characters']
  },
  content: {
    type: String,
    required: [true, 'Content is required'],
    trim: true,
    maxlength: [2000, 'Content cannot exceed 2000 characters']
  },
  rating: {
    type: Number,
    min: [1, 'Rating must be at least 1 star'],
    max: [5, 'Rating cannot exceed 5 stars']
  },
  image: {
    type: String,
    maxlength: [2048, 'Image URL cannot exceed 2048 characters']
  },
  status: {
    type: String,
    enum: {
      values: ['published', 'draft'],
      message: 'Status must be published or draft'
    },
    default: 'draft'
  }
}, { timestamps: true });

module.exports = mongoose.model('CmsTestimonial', cmsTestimonialSchema);
