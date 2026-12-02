const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  sessionNumber: {
    type: String,
    trim: true,
    maxlength: [50, 'Session number cannot exceed 50 characters']
  },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
  status: {
    type: String,
    enum: {
      values: ['active', 'completed'],
      message: 'Status must be active or completed'
    },
    default: 'active'
  },
  paymentStatus: {
    type: String,
    enum: {
      values: ['pending', 'successful', 'not_required'],
      message: 'Payment status must be pending, successful, or not_required'
    },
    default: 'pending'
  },
  billRequested: { type: Boolean, default: false },
  billedAt: { type: Date, default: null },
  guestCount: {
    type: Number,
    default: 2,
    min: [1, 'Guest count must be at least 1'],
    max: [500, 'Guest count cannot exceed 500']
  },
  paymentMethod: {
    type: String,
    enum: {
      values: ['cash', 'upi', 'card', 'online', 'other'],
      message: 'Invalid payment method'
    },
    default: 'cash'
  },
  paymentRef: {
    type: String,
    trim: true,
    maxlength: [100, 'Payment reference cannot exceed 100 characters'],
    default: null
  },
  paymentNote: {
    type: String,
    trim: true,
    maxlength: [500, 'Payment note cannot exceed 500 characters'],
    default: null
  },
  orderIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Order' }],
  subtotal: {
    type: Number,
    default: 0,
    min: [0, 'Subtotal cannot be negative'],
    max: [100000000, 'Subtotal cannot exceed 100,000,000']
  },
  discount: {
    type: Number,
    default: 0,
    min: [0, 'Discount cannot be negative'],
    max: [100000000, 'Discount cannot exceed 100,000,000']
  },
  gst: {
    type: Number,
    default: 0,
    min: [0, 'GST cannot be negative'],
    max: [100000000, 'GST cannot exceed 100,000,000']
  },
  total: {
    type: Number,
    default: 0,
    min: [0, 'Total cannot be negative'],
    max: [100000000, 'Total cannot exceed 100,000,000']
  },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  customerMobile: {
    type: String,
    trim: true,
    maxlength: [20, 'Customer mobile cannot exceed 20 characters'],
    default: null
  },
  customerName: {
    type: String,
    trim: true,
    maxlength: [100, 'Customer name cannot exceed 100 characters'],
    default: null
  },
  appliedOffer: { type: Object, default: null },
  favorites: [{ type: String, default: [] }],
  startedAt: { type: Date, default: Date.now },
  closedAt: { type: Date, default: null },
  paidAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('Session', sessionSchema);
