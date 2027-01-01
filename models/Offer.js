const mongoose = require('mongoose');

const offerSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  name: {
    type: String,
    required: [true, 'Offer title is required'],
    trim: true,
    maxlength: [120, 'Offer title cannot exceed 120 characters']
  },
  type: {
    type: String,
    enum: {
      values: ['repeat_order', 'order_value', 'low_traffic'],
      message: 'Invalid offer type'
    },
    required: [true, 'Offer type is required']
  },
  benefit: {
    type: {
      type: String,
      enum: {
        values: ['percentage', 'flat'],
        message: 'Benefit type must be percentage or flat'
      }
    },
    value: {
      type: Number,
      min: [0, 'Benefit value cannot be negative'],
      max: [1000000, 'Benefit value cannot exceed 1,000,000']
    }
  },
  validity: {
    startDate: { type: Date },
    endDate: { type: Date }
  },
  terms: {
    type: String,
    trim: true,
    maxlength: [2000, 'Terms and conditions cannot exceed 2000 characters']
  },
  image: {
    type: String,
    trim: true,
    default: ''
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  previousOrderAmount: {
    type: Number,
    min: [0, 'Previous order amount cannot be negative'],
    max: [1000000, 'Previous order amount cannot exceed 1,000,000']
  },
  repeatWithinDays: {
    type: Number,
    min: [0, 'Repeat days cannot be negative'],
    max: [365, 'Repeat days cannot exceed 365']
  },
  minimumOrderAmount: {
    type: Number,
    min: [0, 'Minimum order amount cannot be negative'],
    max: [1000000, 'Minimum order amount cannot exceed 1,000,000']
  },
  promotionMode: {
    type: String,
    enum: ['order_value', 'menu_item']
  },
  dayType: {
    type: String,
    enum: ['day_of_week', 'specific_date']
  },
  dayOfWeek: {
    type: String,
    trim: true,
    maxlength: [50, 'Day of week cannot exceed 50 characters']
  },
  // The Indian calendar day, as YYYY-MM-DD.
  specificDate: {
    type: String,
    match: [/^\d{4}-\d{2}-\d{2}$/, 'Please select a valid date']
  },
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
  menuItemName: {
    type: String,
    trim: true,
    maxlength: [120, 'Menu item name cannot exceed 120 characters']
  },
  performance: {
    timesAvailed: {
      type: Number,
      default: 0,
      min: [0, 'Times availed cannot be negative']
    },
    totalDiscountGiven: {
      type: Number,
      default: 0,
      min: [0, 'Total discount given cannot be negative']
    }
  }
}, { timestamps: true });

module.exports = mongoose.model('Offer', offerSchema);
