const mongoose = require('mongoose');

const masterCategorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Master category name is required'],
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [500, 'Description cannot exceed 500 characters']
  },
  image: { type: String, default: null, maxlength: [2048, 'Image URL cannot exceed 2048 characters'] },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
}, { timestamps: true });

module.exports = mongoose.model('MasterCategory', masterCategorySchema);
