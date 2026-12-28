const mongoose = require('mongoose');
const { RESTAURANT_TYPES } = require('../constants/restaurantTypes');

const leadSchema = new mongoose.Schema({
  restaurantName: {
    type: String,
    required: [true, 'Restaurant name is required'],
    trim: true,
    maxlength: [120, 'Restaurant name cannot exceed 120 characters']
  },
  address: {
    fullAddress: {
      type: String,
      trim: true,
      maxlength: [300, 'Full address cannot exceed 300 characters']
    },
    city: {
      type: String,
      required: [true, 'City is required'],
      trim: true,
      maxlength: [80, 'City cannot exceed 80 characters']
    },
    state: {
      type: String,
      trim: true,
      maxlength: [80, 'State cannot exceed 80 characters']
    },
    pincode: {
      type: String,
      trim: true,
      maxlength: [10, 'Pincode cannot exceed 10 characters']
    }
  },
  contactPerson: {
    type: String,
    required: [true, 'Contact person name is required'],
    trim: true,
    maxlength: [100, 'Contact person cannot exceed 100 characters']
  },
  phone: {
    type: String,
    required: [true, 'Phone number is required'],
    trim: true,
    maxlength: [20, 'Phone number cannot exceed 20 characters']
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Email cannot exceed 120 characters']
  },
  restaurantType: {
    type: String,
    enum: {
      values: RESTAURANT_TYPES,
      message: '{VALUE} is not a valid restaurant type'
    },
    set: (v) => (v === '' ? undefined : v)
  },
  website: {
    type: String,
    trim: true,
    maxlength: [255, 'Website URL cannot exceed 255 characters']
  },
  stage: {
    type: String,
    enum: {
      values: ['prospect', 'new_lead', 'contacted', 'qualified', 'interested', 'follow_up', 'converted', 'lost'],
      message: 'Invalid lead stage'
    },
    default: 'prospect'
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  notes: {
    type: String,
    trim: true,
    maxlength: [2000, 'Notes cannot exceed 2000 characters']
  },
  requestedPackage: {
    type: String,
    trim: true,
    maxlength: [100, 'Requested package cannot exceed 100 characters']
  },
  requestedDuration: {
    type: String,
    trim: true,
    maxlength: [50, 'Requested duration cannot exceed 50 characters']
  },
  trialRequested: { type: Boolean, default: false },
  convertedRestaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  activity: [{
    date: { type: Date, default: Date.now },
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: [300, 'Action cannot exceed 300 characters']
    }
  }]
}, { timestamps: true });

module.exports = mongoose.model('Lead', leadSchema);
