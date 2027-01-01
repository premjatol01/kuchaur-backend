const Counter = require('../models/Counter');
const Session = require('../models/Session');
const Order = require('../models/Order');
const { financialYear } = require('../utils/istTime');

/** Creates a counter once. `start` is read only when the counter does not exist yet. */
async function ensure(key, start = async () => 0) {
  if (await Counter.exists({ _id: key })) return;
  const seq = await start();
  await Counter.updateOne({ _id: key }, { $setOnInsert: { seq } }, { upsert: true }).catch((e) => {
    if (e.code !== 11000) throw e;
  });
}

const take = async (key, dbSession = null) =>
  (await Counter.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { returnDocument: 'after', session: dbSession })).seq;

/** Continues from the numbers the restaurant already used. */
const lastUsed = (Model, field, restaurantId) => async () => {
  const rows = await Model.find({ restaurantId }).sort({ createdAt: -1 }).limit(200).select(field).lean();
  return rows.reduce((max, row) => Math.max(max, parseInt(String(row[field] || '').match(/\d+/)?.[0] || 0, 10)), 1000);
};

async function nextSessionNumber(restaurantId) {
  const key = `session:${restaurantId}`;
  await ensure(key, lastUsed(Session, 'sessionNumber', restaurantId));
  return `#S-${await take(key)}`;
}

async function nextOrderNumber(restaurantId) {
  const key = `order:${restaurantId}`;
  await ensure(key, lastUsed(Order, 'orderNumber', restaurantId));
  return `#${await take(key)}`;
}

/** Bill and credit note numbers start again at 1 every financial year, as GST rules expect. */
const billKey = (restaurantId, at, kind) => `${kind}:${restaurantId}:${financialYear(at)}`;
const ensureBillCounter = (restaurantId, at, kind = 'bill') => ensure(billKey(restaurantId, at, kind));
async function nextBillNumber(restaurantId, at, kind = 'bill', dbSession = null) {
  const seq = await take(billKey(restaurantId, at, kind), dbSession);
  // GST allows at most 16 characters.
  return `${kind === 'credit' ? 'CN' : ''}${financialYear(at)}/${String(seq).padStart(5, '0')}`;
}

module.exports = { nextSessionNumber, nextOrderNumber, ensureBillCounter, nextBillNumber };
