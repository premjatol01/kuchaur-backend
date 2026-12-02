const mongoose = require('mongoose');

const staffSchema = new mongoose.Schema(
  {
    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Staff name is required'],
      trim: true,
      maxlength: [100, 'Staff name cannot exceed 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Staff email is required'],
      lowercase: true,
      trim: true,
      maxlength: [120, 'Staff email cannot exceed 120 characters'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please enter a valid email address'],
    },
    phone: {
      type: String,
      trim: true,
      maxlength: [20, 'Phone number cannot exceed 20 characters'],
      default: '',
    },
    roleId: {
      type: String,
      enum: {
        values: ['admin', 'manager', 'kitchen', 'waiter', 'cashier', 'custom'],
        message: 'Invalid staff role',
      },
      default: 'manager',
    },
    roleName: {
      type: String,
      trim: true,
      maxlength: [60, 'Role name cannot exceed 60 characters'],
      default: 'Floor Manager',
    },
    status: {
      type: String,
      enum: {
        values: ['active', 'pending_activation', 'inactive'],
        message: 'Status must be active, pending_activation, or inactive',
      },
      default: 'pending_activation',
    },
    permissions: [
      {
        type: String,
        trim: true,
        maxlength: [80, 'Permission key cannot exceed 80 characters'],
      },
    ],
    activationToken: {
      type: String,
      default: null,
    },
    tokenExpiresAt: {
      type: Date,
      default: null,
    },
    invitedAt: {
      type: Date,
      default: Date.now,
    },
    activatedAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    isOwner: {
      type: Boolean,
      default: false,
    },
    avatar: {
      type: String,
      default: null,
      maxlength: [2048, 'Avatar URL cannot exceed 2048 characters'],
    },
    pushTokens: [
      {
        type: String,
      },
    ],
  },
  { timestamps: true }
);

// Unique email per restaurant
staffSchema.index({ restaurantId: 1, email: 1 }, { unique: true });

module.exports = mongoose.model('Staff', staffSchema);
