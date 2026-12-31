const mongoose = require('mongoose');

/** Plain history of what happened to a restaurant's plan and who did it. */
const subscriptionEventSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  message: { type: String, required: true, maxlength: 500 },
  by: { type: String, default: 'System' }
}, { timestamps: true });

subscriptionEventSchema.index({ restaurantId: 1, createdAt: -1 });

module.exports = mongoose.model('SubscriptionEvent', subscriptionEventSchema);
