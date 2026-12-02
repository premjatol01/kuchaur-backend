const mongoose = require('mongoose');

const menuCategorySchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  masterCategoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'MasterCategory' },
  name: {
    type: String,
    required: [true, 'Category name is required'],
    trim: true,
    maxlength: [100, 'Category name cannot exceed 100 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [500, 'Category description cannot exceed 500 characters']
  },
  image: {
    type: String,
    maxlength: [2048, 'Image URL cannot exceed 2048 characters']
  },
  itemCount: {
    type: Number,
    default: 0,
    min: [0, 'Item count cannot be negative']
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  isTopCategory: { type: Boolean, default: false },
  displayOrder: {
    type: Number,
    default: 0,
    min: [0, 'Display order cannot be negative'],
    max: [100000, 'Display order cannot exceed 100,000']
  }
}, { timestamps: true });

module.exports = mongoose.model('MenuCategory', menuCategorySchema);
