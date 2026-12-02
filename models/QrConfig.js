const mongoose = require('mongoose');

const qrConfigSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'QR config name is required'],
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [500, 'Description cannot exceed 500 characters']
  },
  imageUrl: {
    type: String,
    maxlength: [2048, 'Image URL cannot exceed 2048 characters']
  },
  assignment: {
    type: String,
    enum: {
      values: ['all', 'restaurant'],
      message: 'Assignment must be all or restaurant'
    },
    default: 'all'
  },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  }
}, { timestamps: true });

module.exports = mongoose.model('QrConfig', qrConfigSchema);
