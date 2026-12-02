const mongoose = require('mongoose');

const cmsPageSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Page name is required'],
    trim: true,
    maxlength: [120, 'Page name cannot exceed 120 characters']
  },
  slug: {
    type: String,
    required: [true, 'Page slug is required'],
    unique: true,
    trim: true,
    maxlength: [100, 'Page slug cannot exceed 100 characters']
  },
  status: {
    type: String,
    enum: {
      values: ['published', 'draft'],
      message: 'Status must be published or draft'
    },
    default: 'draft'
  },
  publishedAt: { type: Date, default: null },
  seoTitle: {
    type: String,
    trim: true,
    maxlength: [150, 'SEO title cannot exceed 150 characters']
  },
  metaDescription: {
    type: String,
    trim: true,
    maxlength: [500, 'Meta description cannot exceed 500 characters']
  },
  ogImage: {
    type: String,
    maxlength: [2048, 'OG Image URL cannot exceed 2048 characters']
  },
  blocks: [{
    id: String,
    type: {
      type: String,
      enum: ['heading', 'paragraph', 'richtext', 'image', 'button', 'video', 'spacer', 'section']
    },
    content: String
  }]
}, { timestamps: true });

module.exports = mongoose.model('CmsPage', cmsPageSchema);
