const Order = require('../models/Order');
const Session = require('../models/Session');
const Restaurant = require('../models/Restaurant');
const Customer = require('../models/Customer');
const { HttpError } = require('../utils/httpError');
const { emitToRestaurant, emitToTable } = require('../socket');
const { withTransaction } = require('../utils/withTransaction');
const { nextSessionNumber, nextOrderNumber } = require('./sequence');
const { pickOffer, round2 } = require('./offerEngine');
const { computeBill, activeQty } = require('./tableBill');

const isCancelled = (item) => activeQty(item) <= 0;
const isCancellable = (item) => !isCancelled(item) && item.status !== 'served';

function deriveStatus(items) {
  const live = items.filter((item) => !isCancelled(item));
  if (live.length === 0) return 'cancelled';
  if (live.every((item) => item.status === 'served')) return 'served';
  if (live.every((item) => item.status === 'pending')) return 'pending';
  return 'processing';
}

function recalcOrder(order) {
  order.subtotal = round2(order.items.reduce((sum, item) => sum + (item.price || 0) * activeQty(item), 0));
  order.discount = Math.min(order.discount || 0, order.subtotal);
  order.total = round2(order.subtotal - order.discount);
  order.status = deriveStatus(order.items);
  return order;
}

/** What the table owes for, across all its orders. */
function liveItems(orders) {
  return orders.flatMap((order) =>
    order.items.filter((item) => !isCancelled(item)).map((item) => ({
      menuItemId: item.menuItemId, name: item.name, price: item.price, quantity: activeQty(item),
    }))
  );
}
const subtotalOf = (items) => round2(items.reduce((sum, i) => sum + i.price * i.quantity, 0));
/** Older orders carried the offer inside `discount`; those have `appliedOffer`, so they are not staff discounts. */
const staffDiscountOf = (orders) => round2(orders.filter((o) => o.status !== 'cancelled' && !o.appliedOffer).reduce((sum, o) => sum + (o.discount || 0), 0));

/** Offer, discount, tax and total for a table. `extraItems` adds a cart that is not ordered yet. */
async function priceTable({ restaurant, session = null, orders = [], extraItems = [], mobile, choice = null }) {
  const items = [...liveItems(orders), ...extraItems];
  const subtotal = subtotalOf(items);
  const staffDiscount = staffDiscountOf(orders);
  const { offer, discount: offerDiscount } = await pickOffer({
    restaurant, session, items,
    mobile: mobile === undefined ? session?.customerMobile || null : mobile,
    mode: choice?.mode || session?.offerMode || 'auto',
    offerId: choice ? choice.offerId : session?.offerId,
  });
  return {
    offer, offerDiscount, staffDiscount,
    amounts: computeBill({ subtotal, discount: offerDiscount + staffDiscount, gstSettings: restaurant.gstSettings }),
  };
}

/**
 * Brings an open table's offer, tax and total in line with its orders. When two requests do this at
 * once, only the one that started last writes, because it has seen both changes.
 */
async function recalcSession(sessionId) {
  const session = await Session.findOneAndUpdate({ _id: sessionId, status: 'active' }, { $inc: { recalcSeq: 1 } }, { returnDocument: 'after' });
  if (!session) return Session.findById(sessionId);
  const [orders, restaurant] = await Promise.all([Order.find({ sessionId }), Restaurant.findById(session.restaurantId)]);
  const { offer, offerDiscount, staffDiscount, amounts } = await priceTable({ restaurant, session, orders });
  const updated = await Session.findOneAndUpdate(
    { _id: sessionId, status: 'active', recalcSeq: session.recalcSeq },
    { $set: {
      appliedOffer: offer, offerDiscount, staffDiscount,
      subtotal: amounts.subtotal, discount: amounts.discount, gst: amounts.gst, roundOff: amounts.roundOff, total: amounts.total,
    } },
    { returnDocument: 'after' }
  );
  return updated || Session.findById(sessionId);
}

const findOpenSession = (restaurantId, tableId) => Session.findOne({ restaurantId, tableId, status: 'active' }).sort({ startedAt: 1 });

/** The table's open session, made when there is none. Two phones at once end up on the same one. */
async function openSession(restaurantId, tableId, fields = {}) {
  const open = await findOpenSession(restaurantId, tableId);
  if (open) return open;
  try {
    return await Session.create({ restaurantId, tableId, ...fields, sessionNumber: await nextSessionNumber(restaurantId), startedAt: new Date() });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return findOpenSession(restaurantId, tableId);
  }
}

/** Saves an order on an open table. Returns null when the table was closed a moment ago. */
async function addOrder({ session, items, source, customer, discount = 0 }) {
  const orderNumber = await nextOrderNumber(session.restaurantId);
  return withTransaction(async (tx) => {
    const order = recalcOrder(new Order({
      restaurantId: session.restaurantId, sessionId: session._id, tableId: session.tableId, orderNumber, source, customer, items, discount,
    }));
    const open = await Session.findOneAndUpdate(
      { _id: session._id, status: 'active' },
      // New food means the bill the table asked for is out of date.
      { $push: { orderIds: order._id }, $inc: { orderSeq: 1 }, $set: { billRequested: false, billedAt: null } },
      { session: tx, returnDocument: 'after' }
    );
    if (!open) return null;
    order.tableId = open.tableId;
    try {
      await order.save({ session: tx });
    } catch (error) {
      if (!tx) await Session.updateOne({ _id: session._id }, { $pull: { orderIds: order._id } });
      throw error;
    }
    return order;
  });
}

/** Changes items on an order of an open table. A closed bill cannot be changed. */
async function editOrder({ restaurantId, orderId, change }) {
  const order = await withTransaction(async (tx) => {
    const doc = await Order.findOne({ _id: orderId, restaurantId }).session(tx);
    if (!doc) throw new HttpError(404, 'Order not found');
    const open = await Session.findOneAndUpdate({ _id: doc.sessionId, status: 'active' }, { $inc: { orderSeq: 1 } }, { session: tx });
    if (!open) throw new HttpError(409, 'This table is already closed, so its orders can no longer be changed.');
    change(doc);
    recalcOrder(doc);
    await doc.save({ session: tx });
    return doc;
  });
  const { session, orders } = await refresh(order.sessionId);
  broadcast('order:updated', { session, orders, order });
  return order;
}

/** Totals and orders as they are now. */
async function refresh(sessionId) {
  const session = await recalcSession(sessionId);
  return { session, orders: await Order.find({ sessionId }).sort({ createdAt: 1 }) };
}

/** Tells the restaurant's screens and the phones at the table. */
function broadcast(event, { session, orders, order, ...extra }) {
  const data = { session, orders, ...(order ? { order } : {}), ...extra };
  emitToRestaurant(session.restaurantId, event, data);
  emitToTable(session.tableId, 'session:updated', data);
}

/** Finds or makes the customer record, and counts a visit once per session. */
async function touchCustomer({ restaurantId, mobile, name = '', sessionId = null, verified = false, favorites = [], tx = null, inc = {} }) {
  if (!mobile) return null;
  const now = new Date();
  const seen = sessionId ? await Customer.exists({ restaurantId, mobile, sessions: sessionId }).session(tx) : true;
  const update = {
    $set: { lastVisitAt: now, ...(verified ? { isVerified: true } : {}), ...(sessionId ? { lastSessionId: sessionId } : {}) },
    $setOnInsert: { firstVisitAt: now },
    $inc: { totalVisits: seen ? 0 : 1, ...inc },
    ...(sessionId || favorites.length
      ? { $addToSet: { ...(sessionId ? { sessions: sessionId } : {}), ...(favorites.length ? { favorites: { $each: favorites } } : {}) } }
      : {}),
  };
  const save = () => Customer.findOneAndUpdate({ restaurantId, mobile }, update, { upsert: true, returnDocument: 'after', session: tx });
  const customer = await save().catch((e) => (e.code === 11000 && !tx ? save() : Promise.reject(e)));
  if (name && !customer.name) {
    customer.name = name;
    await customer.save({ session: tx });
  }
  return customer;
}

module.exports = {
  isCancelled, isCancellable, recalcOrder, liveItems, subtotalOf, staffDiscountOf, priceTable, recalcSession,
  findOpenSession, openSession, addOrder, editOrder, refresh, broadcast, touchCustomer,
};
