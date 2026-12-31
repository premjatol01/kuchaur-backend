const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, unique: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: String,
  amount: { type: Number, required: true, min: 0 },
  method: { type: String, enum: { values: ['razorpay', 'upi', 'bank', 'cash', 'other'], message: 'Choose a payment method' }, required: true },
  reference: { type: String, trim: true, maxlength: [100, 'Reference cannot exceed 100 characters'], default: '' },
  receivedAt: { type: Date, default: Date.now },
  recordedBy: { type: String, default: '' }
}, { timestamps: true });

paymentSchema.index({ receivedAt: -1 });

module.exports = mongoose.model('Payment', paymentSchema);
