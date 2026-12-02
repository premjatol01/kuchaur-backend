const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: [120, 'Email cannot exceed 120 characters'],
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please enter a valid email address']
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [20, 'Phone number cannot exceed 20 characters']
  },
  password: {
    type: String,
    required: [true, 'Password is required']
  },
  role: {
    type: String,
    enum: {
      values: ['super_admin', 'restaurant_admin', 'customer'],
      message: 'Invalid user role'
    },
    required: true
  },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  mobile: {
    type: String,
    trim: true,
    maxlength: [20, 'Mobile number cannot exceed 20 characters']
  },
  mobileVerified: { type: Boolean, default: false },
  personalAddress: {
    line1: {
      type: String,
      trim: true,
      maxlength: [150, 'Address line 1 cannot exceed 150 characters'],
      default: ''
    },
    line2: {
      type: String,
      trim: true,
      maxlength: [150, 'Address line 2 cannot exceed 150 characters'],
      default: ''
    },
    area: {
      type: String,
      trim: true,
      maxlength: [100, 'Area cannot exceed 100 characters'],
      default: ''
    },
    landmark: {
      type: String,
      trim: true,
      maxlength: [100, 'Landmark cannot exceed 100 characters'],
      default: ''
    },
    city: {
      type: String,
      trim: true,
      maxlength: [80, 'City cannot exceed 80 characters'],
      default: ''
    },
    state: {
      type: String,
      trim: true,
      maxlength: [80, 'State cannot exceed 80 characters'],
      default: ''
    },
    country: {
      type: String,
      trim: true,
      maxlength: [80, 'Country cannot exceed 80 characters'],
      default: 'India'
    },
    pincode: {
      type: String,
      trim: true,
      maxlength: [10, 'Pincode cannot exceed 10 characters'],
      default: ''
    }
  },
  status: {
    type: String,
    enum: {
      values: ['active', 'inactive'],
      message: 'Status must be active or inactive'
    },
    default: 'active'
  },
  refreshToken: { type: String, default: null },
  resetPasswordToken: { type: String },
  resetPasswordExpire: { type: Date },
  lastLoginAt: { type: Date },
  pushTokens: [{ type: String }]
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
