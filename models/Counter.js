const mongoose = require('mongoose');

/** Atomic running numbers (invoice numbers) and one-time marks (reminders already sent). */
const counterSchema = new mongoose.Schema({
  _id: String,
  seq: { type: Number, default: 0 }
}, { timestamps: true });

module.exports = mongoose.model('Counter', counterSchema);
