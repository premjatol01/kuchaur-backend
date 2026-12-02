const mongoose = require('mongoose');
require('./QrCode');

const tableSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  tableId: {
    type: String,
    trim: true,
    maxlength: [50, 'Table ID cannot exceed 50 characters']
  },
  tableNo: {
    type: String,
    trim: true,
    maxlength: [50, 'Table number/name cannot exceed 50 characters']
  },
  number: {
    type: Number,
    min: [1, 'Table number must be at least 1'],
    max: [99999, 'Table number cannot exceed 99,999']
  },
  capacity: {
    type: Number,
    default: 4,
    min: [1, 'Capacity must be at least 1 seat'],
    max: [200, 'Capacity cannot exceed 200 seats']
  },
  section: {
    type: String,
    default: 'Main Hall',
    trim: true,
    maxlength: [60, 'Section name cannot exceed 60 characters']
  },
  shape: {
    type: String,
    enum: {
      values: ['square', 'round', 'rectangle'],
      message: 'Shape must be square, round, or rectangle'
    },
    default: 'square'
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  qrCodeId: { type: mongoose.Schema.Types.ObjectId, ref: 'QrCode', default: null }
}, { timestamps: true });

module.exports = mongoose.model('Table', tableSchema);
