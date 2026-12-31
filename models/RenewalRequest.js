const mongoose = require('mongoose');

const renewalRequestSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: {
    type: String,
    trim: true,
    maxlength: [120, 'Restaurant name cannot exceed 120 characters']
  },
  adminName: {
    type: String,
    trim: true,
    maxlength: [100, 'Admin name cannot exceed 100 characters']
  },
  adminEmail: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Admin email cannot exceed 120 characters']
  },
  adminPhone: {
    type: String,
    trim: true,
    maxlength: [20, 'Admin phone cannot exceed 20 characters']
  },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
  packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package' },
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  planName: {
    type: String,
    required: [true, 'Plan name is required'],
    trim: true,
    maxlength: [100, 'Plan name cannot exceed 100 characters']
  },
  duration: {
    type: String,
    trim: true,
    maxlength: [50, 'Duration cannot exceed 50 characters']
  },
  durationDays: {
    type: Number,
    default: 30,
    min: [1, 'Duration days must be at least 1'],
    max: [3650, 'Duration days cannot exceed 3,650']
  },
  durationDisplay: {
    type: String,
    trim: true,
    maxlength: [50, 'Duration display cannot exceed 50 characters']
  },
  amount: {
    type: Number,
    required: [true, 'Amount is required'],
    min: [0, 'Amount cannot be negative'],
    max: [100000000, 'Amount cannot exceed 100,000,000']
  },
  transactionRef: {
    type: String,
    trim: true,
    maxlength: [100, 'Transaction reference cannot exceed 100 characters']
  },
  screenshotUrl: {
    type: String,
    maxlength: [2048, 'Screenshot URL cannot exceed 2048 characters']
  },
  screenshot: {
    name: { type: String, trim: true, maxlength: [255, 'Filename cannot exceed 255 characters'] },
    size: { type: Number, max: [50000000, 'File size cannot exceed 50MB'] },
    type: { type: String, trim: true, maxlength: [100, 'File type cannot exceed 100 characters'] },
    url: { type: String, maxlength: [2048, 'URL cannot exceed 2048 characters'] }
  },
  requestType: {
    type: String,
    enum: {
      values: ['renew', 'buy', 'upgrade'],
      message: 'Request type must be renew, buy, or upgrade'
    },
    default: 'renew'
  },
  userNote: {
    type: String,
    trim: true,
    maxlength: [1000, 'User note cannot exceed 1000 characters']
  },
  status: {
    type: String,
    enum: {
      values: ['pending', 'confirmed', 'approved', 'rejected'],
      message: 'Status must be pending, confirmed, approved, or rejected'
    },
    default: 'pending'
  },
  graceUntil: { type: Date, default: null },
  reviewedAt: { type: Date },
  reviewedBy: {
    type: String,
    trim: true,
    maxlength: [100, 'Reviewer name cannot exceed 100 characters']
  },
  reviewNote: {
    type: String,
    trim: true,
    maxlength: [1000, 'Review note cannot exceed 1000 characters']
  },
  requestedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('RenewalRequest', renewalRequestSchema);
