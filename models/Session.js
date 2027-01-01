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
      values: ['pending', 'successful', 'not_required', 'unpaid'],
      message: 'Payment status must be pending, successful, not_required, or unpaid'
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
      values: ['cash', 'upi', 'card', 'online', 'other', 'split', null],
      message: 'Invalid payment method'
    },
    default: null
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
  // One offer per table bill. 'auto' keeps the best one, 'manual' the diner's choice, 'removed' none.
  offerMode: { type: String, enum: ['auto', 'manual', 'removed'], default: 'auto' },
  offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer', default: null },
  offerDiscount: { type: Number, default: 0, min: 0 },
  staffDiscount: { type: Number, default: 0, min: 0 },
  roundOff: { type: Number, default: 0 },
  // The number passed the OTP check, or staff entered it.
  mobileVerified: { type: Boolean, default: false },
  // Goes up with every order, so a payment can tell that an order arrived in between.
  orderSeq: { type: Number, default: 0 },
  recalcSeq: { type: Number, default: 0 },
  mergedInto: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', default: null },
  // The issued bill, saved as printed. Later menu or tax changes do not touch it.
  billNumber: { type: String, default: null },
  bill: { type: Object, default: null },
  payments: [{
    _id: false,
    kind: { type: String, enum: ['payment', 'refund'], default: 'payment' },
    method: { type: String, enum: ['cash', 'upi', 'card', 'online', 'other'] },
    amount: { type: Number, min: 0 },
    ref: { type: String, maxlength: 100, default: null },
    creditNote: { type: String, default: null },
    gst: { type: Number, default: 0 },
    reason: { type: String, maxlength: 500, default: null },
    by: { type: String, default: null },
    at: { type: Date, default: Date.now }
  }],
  refundedTotal: { type: Number, default: 0, min: 0 },
  billLog: [{
    _id: false,
    action: String,
    detail: { type: String, maxlength: 600 },
    by: String,
    at: { type: Date, default: Date.now }
  }],
  closeReason: { type: String, trim: true, maxlength: [500, 'Reason cannot exceed 500 characters'], default: null },
  favorites: [{ type: String, default: [] }],
  startedAt: { type: Date, default: Date.now },
  closedAt: { type: Date, default: null },
  paidAt: { type: Date, default: null }
}, { timestamps: true });

sessionSchema.index({ restaurantId: 1, status: 1, startedAt: -1 });
sessionSchema.index({ restaurantId: 1, customerMobile: 1, paidAt: -1 });
// The "one open session per table" index is made by jobs/orderJobs.js, after old duplicates are gone.

module.exports = mongoose.model('Session', sessionSchema);
