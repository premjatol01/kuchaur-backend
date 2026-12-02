const mongoose = require('mongoose');

const qrCodeSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant' },
  name: {
    type: String,
    trim: true,
    maxlength: [100, 'QR name cannot exceed 100 characters']
  },
  type: {
    type: String,
    enum: {
      values: ['template', 'standard', 'plain', 'premium', 'custom'],
      message: 'Invalid QR code type'
    },
    default: 'standard'
  },
  layout: {
    type: String,
    trim: true,
    maxlength: [50, 'Layout name cannot exceed 50 characters']
  },
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'QRTemplate', default: null },
  status: {
    type: String,
    enum: {
      values: ['available', 'assigned', 'inactive'],
      message: 'Status must be available, assigned, or inactive'
    },
    default: 'available'
  },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
  imageUrl: { type: String, maxlength: [2048, 'Image URL cannot exceed 2048 characters'] },
  scanUrl: { type: String, maxlength: [2048, 'Scan URL cannot exceed 2048 characters'] }
}, { timestamps: true });

module.exports = mongoose.model('QrCode', qrCodeSchema);
