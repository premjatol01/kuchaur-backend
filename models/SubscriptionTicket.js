const mongoose = require('mongoose');

const subscriptionTicketSchema = new mongoose.Schema({
  ticketNumber: {
    type: String,
    required: true,
    trim: true,
    maxlength: [50, 'Ticket number cannot exceed 50 characters']
  },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: {
    type: String,
    trim: true,
    maxlength: [120, 'Restaurant name cannot exceed 120 characters']
  },
  adminName: {
    type: String,
    trim: true,
    maxlength: [100, 'Admin name cannot exceed 100 characters']
  },
  adminEmail: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: [120, 'Admin email cannot exceed 120 characters']
  },
  adminPhone: {
    type: String,
    trim: true,
    maxlength: [20, 'Admin phone cannot exceed 20 characters']
  },
  subject: {
    type: String,
    required: [true, 'Subject is required'],
    trim: true,
    maxlength: [200, 'Subject cannot exceed 200 characters']
  },
  message: {
    type: String,
    required: [true, 'Message is required'],
    trim: true,
    maxlength: [3000, 'Message cannot exceed 3000 characters']
  },
  paymentRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'RenewalRequest' },
  status: {
    type: String,
    enum: {
      values: ['open', 'in_progress', 'resolved'],
      message: 'Status must be open, in_progress, or resolved'
    },
    default: 'open'
  },
  adminReply: {
    type: String,
    trim: true,
    maxlength: [3000, 'Reply cannot exceed 3000 characters'],
    default: ''
  },
  repliedAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('SubscriptionTicket', subscriptionTicketSchema);
