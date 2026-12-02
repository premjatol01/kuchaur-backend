const mongoose = require('mongoose');

const designRequestSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  requestType: { 
    type: String, 
    enum: {
      values: ['Menu Design', 'QR Template Design', 'Offer Banner Design', 'Offer Banner', 'Other'],
      message: 'Invalid design request type'
    },
    default: 'Menu Design' 
  },
  title: {
    type: String,
    trim: true,
    maxlength: [150, 'Title cannot exceed 150 characters'],
    default: ''
  },
  description: {
    type: String,
    required: [true, 'Description is required'],
    trim: true,
    maxlength: [3000, 'Description cannot exceed 3000 characters']
  },
  attachment: {
    name: { type: String, trim: true, maxlength: [255, 'Filename cannot exceed 255 characters'] },
    size: { type: Number, max: [50000000, 'File size cannot exceed 50MB'] },
    type: { type: String, trim: true, maxlength: [100, 'File type cannot exceed 100 characters'] },
    url: { type: String, maxlength: [2048, 'URL cannot exceed 2048 characters'] }
  },
  status: { 
    type: String, 
    enum: {
      values: ['pending', 'in_progress', 'completed', 'rejected'],
      message: 'Status must be pending, in_progress, completed, or rejected'
    },
    default: 'pending' 
  },
  adminRemarks: {
    type: String,
    trim: true,
    maxlength: [2000, 'Remarks cannot exceed 2000 characters'],
    default: ''
  },
  completedAttachment: {
    name: { type: String, trim: true, maxlength: [255, 'Filename cannot exceed 255 characters'] },
    size: { type: Number, max: [50000000, 'File size cannot exceed 50MB'] },
    type: { type: String, trim: true, maxlength: [100, 'File type cannot exceed 100 characters'] },
    url: { type: String, maxlength: [2048, 'URL cannot exceed 2048 characters'] }
  },
  completedAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('DesignRequest', designRequestSchema);
