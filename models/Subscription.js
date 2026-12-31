const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema({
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
  packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', required: true },
  packageName: {
    type: String,
    trim: true,
    maxlength: [100, 'Package name cannot exceed 100 characters']
  },
  duration: {
    type: Number,
    min: [1, 'Duration must be at least 1 day'],
    max: [3650, 'Duration cannot exceed 3,650 days']
  },
  durationDisplay: {
    type: String,
    trim: true,
    maxlength: [50, 'Duration display cannot exceed 50 characters']
  },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  price: {
    type: Number,
    default: 0,
    min: [0, 'Price cannot be negative'],
    max: [100000000, 'Price cannot exceed 100,000,000']
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'expiring', 'expired', 'cancelled', 'scheduled', 'replaced'],
      message: 'Invalid subscription status'
    },
    default: 'active'
  },
  features: [{
    type: String,
    trim: true,
    maxlength: [100, 'Feature name cannot exceed 100 characters']
  }],
  maxTables: { type: Number },
  version: { type: Number },
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  cancelAtEnd: { type: Boolean, default: false },
  // Money paid for startDate to endDate, used for upgrade credit. Kept on scheduled rows too.
  paidValue: { type: Number }
}, { timestamps: true });

subscriptionSchema.index({ restaurantId: 1, status: 1 });

module.exports = mongoose.model('Subscription', subscriptionSchema);
