const mongoose = require('mongoose');

const bizGrowthSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Resource title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters'],
    },
    type: {
      type: String,
      enum: {
        values: ['blog', 'youtube', 'news', 'social'],
        message: 'Type must be blog, youtube, news, or social',
      },
      required: [true, 'Resource type is required'],
      index: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
    },
    content: {
      type: String,
      default: '',
      maxlength: [20000, 'Content cannot exceed 20,000 characters'],
    },
    url: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2048, 'URL cannot exceed 2048 characters'],
    },
    thumbnail: {
      type: String,
      default: '',
      maxlength: [2048, 'Thumbnail URL cannot exceed 2048 characters'],
    },
    category: {
      type: String,
      default: 'Marketing',
      trim: true,
      maxlength: [60, 'Category cannot exceed 60 characters'],
      index: true,
    },
    platform: {
      type: String,
      default: '',
      trim: true,
      maxlength: [60, 'Platform cannot exceed 60 characters'],
    },
    sourceName: {
      type: String,
      default: 'KuchAur Growth Team',
      trim: true,
      maxlength: [100, 'Source name cannot exceed 100 characters'],
    },
    readTime: {
      type: String,
      default: '5 min read',
      trim: true,
      maxlength: [30, 'Read time cannot exceed 30 characters'],
    },
    status: {
      type: String,
      enum: {
        values: ['active', 'inactive'],
        message: 'Status must be active or inactive',
      },
      default: 'active',
      index: true,
    },
    featured: {
      type: Boolean,
      default: false,
    },
    viewsCount: {
      type: Number,
      default: 0,
      min: [0, 'Views count cannot be negative'],
    },
    order: {
      type: Number,
      default: 0,
      min: [0, 'Order cannot be negative'],
      max: [100000, 'Order cannot exceed 100,000'],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BizGrowth', bizGrowthSchema);
