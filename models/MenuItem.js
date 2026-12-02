const mongoose = require('mongoose');

const variantSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Portion name is required'],
    trim: true,
    maxlength: [50, 'Portion name cannot exceed 50 characters']
  },
  price: {
    type: Number,
    required: [true, 'Portion price is required'],
    min: [0, 'Portion price cannot be negative'],
    max: [1000000, 'Portion price cannot exceed 1,000,000']
  },
  mrp: {
    type: Number,
    min: [0, 'Portion MRP cannot be negative'],
    max: [1000000, 'Portion MRP cannot exceed 1,000,000']
  },
  serves: {
    type: String,
    trim: true,
    maxlength: [50, 'Portion serves description cannot exceed 50 characters']
  },
  isDefault: { type: Boolean, default: false },
  status: {
    type: String,
    enum: {
      values: ['available', 'unavailable'],
      message: 'Status must be available or unavailable'
    },
    default: 'available'
  }
}, { _id: false });

const menuItemSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuCategory' },
  masterItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MasterItem' },
  name: {
    type: String,
    required: [true, 'Item name is required'],
    trim: true,
    maxlength: [100, 'Item name cannot exceed 100 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  price: {
    type: Number,
    required: [true, 'Price is required'],
    min: [0, 'Price cannot be negative'],
    max: [1000000, 'Price cannot exceed 1,000,000']
  },
  mrp: {
    type: Number,
    min: [0, 'MRP cannot be negative'],
    max: [1000000, 'MRP cannot exceed 1,000,000']
  },
  hasVariants: { type: Boolean, default: false },
  variants: [variantSchema],
  image: {
    type: String,
    maxlength: [2048, 'Image URL cannot exceed 2048 characters']
  },
  foodType: {
    type: String,
    enum: {
      values: ['veg', 'non-veg', 'egg'],
      message: 'Food type must be veg, non-veg, or egg'
    }
  },
  status: {
    type: String,
    enum: {
      values: ['available', 'unavailable'],
      message: 'Status must be available or unavailable'
    },
    default: 'available'
  },
  isPopular: { type: Boolean, default: false },
  isBestseller: { type: Boolean, default: false },
  prepTime: {
    type: Number,
    min: [0, 'Preparation time cannot be negative'],
    max: [720, 'Preparation time cannot exceed 720 minutes']
  },
  serves: {
    type: Number,
    min: [1, 'Serves must be at least 1 person'],
    max: [100, 'Serves cannot exceed 100 people']
  },
  calories: {
    type: Number,
    min: [0, 'Calories cannot be negative'],
    max: [50000, 'Calories cannot exceed 50,000']
  },
  spiciness: {
    type: String,
    enum: {
      values: ['none', 'mild', 'medium', 'spicy', 'extra-spicy'],
      message: 'Spiciness must be none, mild, medium, spicy, or extra-spicy'
    }
  },
  dietaryFlags: [{
    type: String,
    trim: true,
    maxlength: [50, 'Dietary flag cannot exceed 50 characters']
  }]
}, { timestamps: true });

module.exports = mongoose.model('MenuItem', menuItemSchema);
