const mongoose = require('mongoose');

const comboSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  name: {
    type: String,
    required: [true, 'Combo name is required'],
    trim: true,
    maxlength: [120, 'Combo name cannot exceed 120 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  itemIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' }],
  price: {
    type: Number,
    required: [true, 'Combo price is required'],
    min: [0, 'Combo price cannot be negative'],
    max: [1000000, 'Combo price cannot exceed 1,000,000']
  },
  mrp: {
    type: Number,
    min: [0, 'Combo MRP cannot be negative'],
    max: [1000000, 'Combo MRP cannot exceed 1,000,000']
  },
  image: {
    type: String,
    maxlength: [2048, 'Image URL cannot exceed 2048 characters']
  },
  badge: {
    type: String,
    trim: true,
    maxlength: [50, 'Badge text cannot exceed 50 characters']
  },
  status: {
    type: String,
    enum: {
      values: ['available', 'unavailable'],
      message: 'Status must be available or unavailable'
    },
    default: 'available'
  },
  isPopular: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('Combo', comboSchema);
