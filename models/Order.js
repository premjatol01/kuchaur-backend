const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', required: true },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
  orderNumber: {
    type: String,
    trim: true,
    maxlength: [50, 'Order number cannot exceed 50 characters']
  },
  source: {
    type: String,
    enum: {
      values: ['qr', 'manual'],
      message: 'Source must be qr or manual'
    },
    default: 'qr'
  },
  customer: {
    mobile: {
      type: String,
      trim: true,
      maxlength: [20, 'Customer mobile cannot exceed 20 characters'],
      default: null
    },
    name: {
      type: String,
      trim: true,
      maxlength: [100, 'Customer name cannot exceed 100 characters'],
      default: null
    },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null }
  },
  items: [{
    menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
    isCombo: { type: Boolean, default: false },
    name: {
      type: String,
      trim: true,
      maxlength: [120, 'Item name cannot exceed 120 characters']
    },
    variantName: {
      type: String,
      trim: true,
      maxlength: [50, 'Variant name cannot exceed 50 characters'],
      default: null
    },
    price: {
      type: Number,
      min: [0, 'Item price cannot be negative'],
      max: [1000000, 'Item price cannot exceed 1,000,000']
    },
    quantity: {
      type: Number,
      min: [1, 'Quantity must be at least 1'],
      max: [1000, 'Quantity cannot exceed 1,000']
    },
    imageUrl: {
      type: String,
      maxlength: [2048, 'Image URL cannot exceed 2048 characters']
    },
    cancelledQty: {
      type: Number,
      default: 0,
      min: [0, 'Cancelled quantity cannot be negative'],
      max: [1000, 'Cancelled quantity cannot exceed 1,000']
    },
    status: {
      type: String,
      enum: {
        values: ['pending', 'processing', 'served', 'cancelled'],
        message: 'Item status must be pending, processing, served, or cancelled'
      },
      default: 'pending'
    }
  }],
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
  total: {
    type: Number,
    default: 0,
    min: [0, 'Total cannot be negative'],
    max: [100000000, 'Total cannot exceed 100,000,000']
  },
  appliedOffer: { type: Object, default: null },
  status: {
    type: String,
    enum: {
      values: ['pending', 'processing', 'served', 'partially_cancelled', 'cancelled'],
      message: 'Status must be pending, processing, served, partially_cancelled, or cancelled'
    },
    default: 'pending'
  },
  cancelReason: {
    type: String,
    trim: true,
    maxlength: [200, 'Cancellation reason cannot exceed 200 characters'],
    default: null
  },
  cancelComment: {
    type: String,
    trim: true,
    maxlength: [500, 'Cancellation comment cannot exceed 500 characters'],
    default: null
  },
  cancelledAt: { type: Date, default: null },
  cancellations: [{
    itemId: mongoose.Schema.Types.ObjectId,
    items: [{ _id: false, itemId: mongoose.Schema.Types.ObjectId, name: String, variantName: String, quantity: Number, price: Number }],
    by: { type: String, default: null },
    quantity: {
      type: Number,
      min: [1, 'Cancellation quantity must be at least 1'],
      max: [100000, 'Cancellation quantity cannot exceed 100,000']
    },
    reason: {
      type: String,
      trim: true,
      maxlength: [200, 'Cancellation reason cannot exceed 200 characters']
    },
    comment: {
      type: String,
      trim: true,
      maxlength: [500, 'Cancellation comment cannot exceed 500 characters']
    },
    at: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

orderSchema.index({ sessionId: 1, createdAt: 1 });
orderSchema.index({ restaurantId: 1, createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);
