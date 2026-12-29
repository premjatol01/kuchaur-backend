const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    recipientType: {
      type: String,
      enum: {
        values: ['super_admin', 'restaurant'],
        message: 'Recipient type must be super_admin or restaurant'
      },
      required: true,
      index: true,
    },
    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      default: null,
      index: true,
    },
    targetRoles: [
      {
        type: String,
        enum: ['admin', 'manager', 'kitchen', 'cashier', 'waiter', 'all'],
        default: ['all'],
      },
    ],
    category: {
      type: String,
      enum: {
        values: [
          'lead',
          'subscription',
          'order',
          'biz_growth',
          'system',
          'waiter_call',
          'ticket',
          'inquiry',
        ],
        message: 'Invalid notification category'
      },
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Notification title is required'],
      trim: true,
      maxlength: [150, 'Notification title cannot exceed 150 characters'],
    },
    message: {
      type: String,
      required: [true, 'Notification message is required'],
      trim: true,
      maxlength: [1000, 'Notification message cannot exceed 1000 characters'],
    },
    actionUrl: {
      type: String,
      trim: true,
      maxlength: [2048, 'Action URL cannot exceed 2048 characters'],
      default: '',
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes for fast query
notificationSchema.index({ recipientType: 1, restaurantId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
