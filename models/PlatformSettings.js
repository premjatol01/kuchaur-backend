const mongoose = require('mongoose');

const platformSettingsSchema = new mongoose.Schema({
  platformName: {
    type: String,
    required: [true, 'Platform name is required'],
    trim: true,
    maxlength: [100, 'Platform name cannot exceed 100 characters']
  },
  logoUrl: { type: String, maxlength: [2048, 'Logo URL cannot exceed 2048 characters'] },
  faviconUrl: { type: String, maxlength: [2048, 'Favicon URL cannot exceed 2048 characters'] },
  platformStatus: {
    type: String,
    enum: {
      values: ['Active', 'Maintenance', 'Disabled'],
      message: 'Status must be Active, Maintenance, or Disabled'
    },
    default: 'Active'
  },
  companyName: {
    type: String,
    trim: true,
    maxlength: [120, 'Company name cannot exceed 120 characters']
  },
  supportEmail: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Support email cannot exceed 120 characters']
  },
  supportPhone: {
    type: String,
    trim: true,
    maxlength: [20, 'Support phone cannot exceed 20 characters']
  },
  address: {
    type: String,
    trim: true,
    maxlength: [300, 'Address cannot exceed 300 characters']
  },
  websiteUrl: {
    type: String,
    trim: true,
    maxlength: [255, 'Website URL cannot exceed 255 characters']
  },
  copyrightText: {
    type: String,
    trim: true,
    maxlength: [200, 'Copyright text cannot exceed 200 characters']
  },
  platformWebsiteEnabled: { type: Boolean, default: true },
  restaurantWebsiteAvailability: { type: Boolean, default: true },
  currency: { type: String, trim: true, maxlength: [10, 'Currency cannot exceed 10 characters'], default: 'INR' },
  timezone: { type: String, trim: true, maxlength: [50, 'Timezone cannot exceed 50 characters'], default: 'Asia/Kolkata' },
  dateFormat: { type: String, trim: true, maxlength: [30, 'Date format cannot exceed 30 characters'], default: 'DD/MM/YYYY' },
  timeFormat: { type: String, trim: true, maxlength: [20, 'Time format cannot exceed 20 characters'], default: '12 Hour' },
  maintenanceEnabled: { type: Boolean, default: false },
  maintenanceMessage: {
    type: String,
    trim: true,
    maxlength: [500, 'Maintenance message cannot exceed 500 characters']
  },
  paymentQrUrl: { type: String, default: null, maxlength: [2048, 'QR URL cannot exceed 2048 characters'] },
  paymentUpiId: {
    type: String,
    trim: true,
    maxlength: [100, 'UPI ID cannot exceed 100 characters'],
    default: 'kuchaur@upi'
  },
  paymentAccountName: {
    type: String,
    trim: true,
    maxlength: [120, 'Account name cannot exceed 120 characters'],
    default: 'KuchAur Technologies'
  },
  paymentBankDetails: {
    type: String,
    trim: true,
    maxlength: [1000, 'Bank details cannot exceed 1000 characters'],
    default: ''
  },
  paymentInstructions: {
    type: String,
    trim: true,
    maxlength: [1000, 'Instructions cannot exceed 1000 characters'],
    default: 'Scan the QR code using any UPI app (GPay, PhonePe, Paytm), complete the payment, and upload the screenshot with transaction reference / UTR number.'
  },
  billing: {
    invoicePrefix: { type: String, trim: true, uppercase: true, maxlength: [8, 'Prefix cannot exceed 8 characters'], match: [/^[A-Z0-9]+$/i, 'Use letters and numbers only in the prefix'], default: 'KA' },
    gstRate: { type: Number, min: [0, 'GST cannot be negative'], max: [28, 'GST cannot exceed 28%'], default: 0 },
    gstin: { type: String, trim: true, uppercase: true, maxlength: [15, 'GSTIN has 15 characters'], default: '' },
    graceDays: { type: Number, min: [0, 'Grace days cannot be negative'], max: [30, 'Grace cannot exceed 30 days'], default: 3 },
    renewalInvoiceDays: { type: Number, min: [1, 'Send at least 1 day before'], max: [30, 'Send at most 30 days before'], default: 7 },
    // Off until the super admin has checked who would be affected.
    enforceExpiry: { type: Boolean, default: false }
  }
}, { timestamps: true });

module.exports = mongoose.model('PlatformSettings', platformSettingsSchema);
