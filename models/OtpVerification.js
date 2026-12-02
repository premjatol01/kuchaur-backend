const mongoose = require('mongoose');

const otpVerificationSchema = new mongoose.Schema(
  {
    mobile: {
      type: String,
      required: [true, 'Mobile number is required'],
      index: true,
      trim: true,
      maxlength: [20, 'Mobile number cannot exceed 20 characters']
    },
    otp: {
      type: String,
      required: [true, 'OTP is required'],
      trim: true,
      maxlength: [10, 'OTP cannot exceed 10 characters']
    },
    channel: {
      type: String,
      enum: {
        values: ['whatsapp', 'sms'],
        message: 'Channel must be whatsapp or sms'
      },
      default: 'whatsapp',
    },
    attempts: {
      type: Number,
      default: 0,
      min: [0, 'Attempts cannot be negative'],
      max: [20, 'Maximum attempts exceeded']
    },
    verified: {
      type: Boolean,
      default: false,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('OtpVerification', otpVerificationSchema);
