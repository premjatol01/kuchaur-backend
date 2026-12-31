const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema({
  number: { type: String, default: undefined },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: { type: String, trim: true },
  // start: new plan. renew: more time on the same plan. upgrade: new plan with credit for unused days.
  // downgrade: smaller plan that begins when the current one ends. custom: any other charge.
  kind: { type: String, enum: ['start', 'renew', 'upgrade', 'downgrade', 'custom'], required: true },
  source: { type: String, enum: ['checkout', 'admin', 'renewal'], default: 'admin' },
  status: { type: String, enum: ['issued', 'paid', 'void'], default: 'issued' },
  // The plan being bought, copied so a later price or module change cannot alter a sent invoice.
  order: {
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package' },
    packageName: String,
    version: Number,
    features: { type: [String], default: undefined },
    maxTables: Number,
    duration: String,
    durationDays: Number,
    durationDisplay: String,
    price: Number,
    startDate: Date
  },
  lines: [{ _id: false, label: { type: String, trim: true, maxlength: 200 }, amount: Number }],
  subtotal: { type: Number, default: 0 },
  discount: { type: Number, default: 0, min: 0 },
  taxRate: { type: Number, default: 0 },
  tax: { type: Number, default: 0 },
  total: { type: Number, required: true, min: 0 },
  seller: { name: String, address: String, gstin: String, email: String, phone: String },
  buyer: { name: String, contact: String, email: String, phone: String, address: String, gstin: String },
  issuedAt: { type: Date, default: Date.now },
  dueAt: { type: Date, default: null },
  paidAt: { type: Date, default: null },
  appliedAt: { type: Date, default: null },
  voidedAt: { type: Date, default: null },
  voidReason: { type: String, trim: true, maxlength: 300 },
  // Stops the scheduled job from sending two renewal invoices for one period.
  dedupeKey: { type: String, default: undefined },
  razorpay: { linkId: { type: String, default: undefined }, url: String, expiresAt: Date, error: String },
  note: { type: String, trim: true, maxlength: 500 },
  createdBy: { type: String, default: '' }
}, { timestamps: true });

invoiceSchema.index({ number: 1 }, { unique: true, sparse: true });
invoiceSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
invoiceSchema.index({ 'razorpay.linkId': 1 }, { sparse: true });
invoiceSchema.index({ restaurantId: 1, createdAt: -1 });
invoiceSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('Invoice', invoiceSchema);
