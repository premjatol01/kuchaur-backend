const mongoose = require('mongoose');

const masterItemSchema = new mongoose.Schema({
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'MasterCategory', required: true },
  name: {
    type: String,
    required: [true, 'Master item name is required'],
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  description: {
    type: String,
    default: '',
    trim: true,
    maxlength: [1000, 'Description cannot exceed 1000 characters']
  },
  image: { type: String, maxlength: [2048, 'Image URL cannot exceed 2048 characters'] },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  }
}, { timestamps: true });

module.exports = mongoose.model('MasterItem', masterItemSchema);
