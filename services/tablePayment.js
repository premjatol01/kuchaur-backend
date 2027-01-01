const Order = require('../models/Order');
const Session = require('../models/Session');
const Restaurant = require('../models/Restaurant');
const Table = require('../models/Table');
const Offer = require('../models/Offer');
const { HttpError } = require('../utils/httpError');
const { withTransaction } = require('../utils/withTransaction');
const { ensureBillCounter, nextBillNumber } = require('./sequence');
const { computeBill, buildBill } = require('./tableBill');
const { round2 } = require('./offerEngine');
const { isCancelled, recalcOrder, liveItems, subtotalOf, priceTable, touchCustomer } = require('./tableSession');

const METHODS = ['cash', 'upi', 'card', 'online', 'other'];
const same = (a, b) => Math.abs(a - b) < 0.005;
const text = (value) => String(value ?? '').trim();
const limited = (value, max, label) => {
  const clean = text(value);
  if (clean.length > max) throw new HttpError(400, `${label} cannot exceed ${max} characters.`);
  return clean;
};
const failWith = (status, message, extra) => Object.assign(new HttpError(status, message), { extra });

/** Checks how the customer paid. One method, or several that add up to the bill. */
function readPayments(body, total, { at, by }) {
  const rows = Array.isArray(body.payments) && body.payments.length
    ? body.payments
    : [{ method: body.paymentMethod || 'cash', amount: total, ref: body.paymentRef }];
  if (rows.length > 5) throw new HttpError(400, 'A bill can be split into up to 5 payments.');
  const payments = rows.map((row) => {
    const method = text(row.method).toLowerCase();
    const amount = round2(Number(row.amount));
    if (!METHODS.includes(method)) throw new HttpError(400, 'Choose cash, UPI, card, online or other as the payment method.');
    if (!Number.isFinite(amount) || amount < 0 || (rows.length > 1 && amount === 0)) throw new HttpError(400, 'Enter an amount for every payment.');
    return { kind: 'payment', method, amount, ref: limited(row.ref, 100, 'Payment reference') || null, at, by };
  });
  if (!same(payments.reduce((sum, p) => sum + p.amount, 0), total)) {
    throw new HttpError(400, `The payments must add up to ₹${total}.`);
  }
  return payments;
}
const methodOf = (payments) => (new Set(payments.map((p) => p.method)).size > 1 ? 'split' : payments[0].method);

const openFilter = (session) => ({ _id: session._id, status: 'active', orderSeq: session.orderSeq || { $in: [0, null] } });

async function loadOpen({ restaurantId, sessionId, tx }) {
  const session = await Session.findOne({ _id: sessionId, restaurantId }).session(tx);
  if (!session) throw new HttpError(404, 'Session not found');
  if (session.status === 'completed') throw failWith(409, 'This table is already closed.', { reason: 'closed' });
  const orders = await Order.find({ sessionId: session._id }).sort({ createdAt: 1 }).session(tx);
  return { session, orders };
}

/** Takes the payment, issues the bill and frees the table, all together or not at all. */
async function settle({ restaurantId, sessionId, body, by }) {
  const at = new Date();
  const note = limited(body.paymentNote, 500, 'Payment note');
  const name = limited(body.customerName, 100, 'Customer name');
  const mobile = text(body.customerMobile).replace(/\D/g, '');
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) throw new HttpError(400, 'Customer mobile must be a valid 10-digit mobile number.');
  const ownDiscount = body.discount === undefined || body.discount === null || body.discount === '' ? null : Number(body.discount);
  await ensureBillCounter(restaurantId, at);

  return withTransaction(async (tx) => {
    const { session, orders } = await loadOpen({ restaurantId, sessionId, tx });
    const restaurant = await Restaurant.findById(restaurantId).session(tx);

    const waiting = orders.flatMap((o) => o.items.filter((i) => !isCancelled(i) && i.status !== 'served').map((i) => ({ order: o.orderNumber, item: i.name })));
    if (waiting.length && body.markDelivered !== true) {
      throw failWith(400, 'Some items are not marked as delivered yet. Confirm they reached the table, or cancel them, before taking payment.', { reason: 'unresolved', unresolved: waiting });
    }

    // The number that opened the table stays. A number typed at the counter only fills a gap.
    if (mobile && !(session.customerMobile && session.mobileVerified)) session.customerMobile = mobile;
    if (name) session.customerName = name;

    const items = liveItems(orders);
    const subtotal = subtotalOf(items);
    let priced;
    if (ownDiscount === null) {
      priced = await priceTable({ restaurant, session, orders });
    } else {
      if (!Number.isFinite(ownDiscount) || ownDiscount < 0 || ownDiscount > subtotal) throw new HttpError(400, `Discount must be between ₹0 and ₹${subtotal}.`);
      priced = { offer: null, offerDiscount: 0, staffDiscount: ownDiscount, amounts: computeBill({ subtotal, discount: ownDiscount, gstSettings: restaurant.gstSettings }) };
    }
    const { offer, offerDiscount, staffDiscount, amounts } = priced;
    if (body.expectedTotal !== undefined && !same(Number(body.expectedTotal), amounts.total)) {
      throw failWith(409, `The bill has changed to ₹${amounts.total}. Please check it with the customer and confirm again.`, { reason: 'bill_changed', data: amounts });
    }

    for (const order of orders) {
      let changed = false;
      order.items.forEach((item) => {
        if (isCancelled(item) || item.status === 'served') return;
        item.status = 'served';
        changed = true;
      });
      if (changed) await recalcOrder(order).save({ session: tx });
    }

    Object.assign(session, { appliedOffer: offer, offerDiscount, staffDiscount });
    const payments = amounts.total > 0 ? readPayments(body, amounts.total, { at, by }) : [];
    const table = await Table.findById(session.tableId).session(tx).lean();
    const set = {
      status: 'completed',
      paymentStatus: amounts.total > 0 ? 'successful' : 'not_required',
      subtotal: amounts.subtotal, discount: amounts.discount, gst: amounts.gst, roundOff: amounts.roundOff, total: amounts.total,
      appliedOffer: offer, offerDiscount, staffDiscount,
      payments,
      paymentMethod: payments.length ? methodOf(payments) : null,
      paymentRef: payments.length === 1 ? payments[0].ref : null,
      paymentNote: note || null,
      customerMobile: session.customerMobile, customerName: session.customerName,
      paidAt: amounts.total > 0 ? at : null, closedAt: at,
      orderIds: orders.map((o) => o._id),
    };
    const claimed = await Session.findOneAndUpdate(openFilter(session), { $set: set }, { session: tx, returnDocument: 'after' });
    if (!claimed) throw failWith(409, 'This table changed a moment ago. Please check the bill and try again.', { reason: 'bill_changed' });

    let paid = claimed;
    if (items.length) {
      const bill = buildBill({
        restaurant, session: claimed, orders, amounts, cashier: by, at,
        tableName: table?.tableNo || table?.tableId || (table?.number ? `Table ${table.number}` : ''),
      });
      bill.number = await nextBillNumber(restaurantId, at, 'bill', tx);
      paid = await Session.findOneAndUpdate({ _id: claimed._id }, { $set: { billNumber: bill.number, bill } }, { session: tx, returnDocument: 'after' });
    }

    if (offer) {
      await Offer.updateOne({ _id: offer._id, restaurantId }, { $inc: { 'performance.timesAvailed': 1, 'performance.totalDiscountGiven': offerDiscount } }, { session: tx });
    }
    if (paid.customerMobile) {
      const customer = await touchCustomer({ restaurantId, mobile: paid.customerMobile, name: paid.customerName || '', sessionId: paid._id, tx, inc: { totalSpend: amounts.total } });
      if (String(paid.customerId || '') !== String(customer._id)) {
        paid = await Session.findOneAndUpdate({ _id: paid._id }, { $set: { customerId: customer._id } }, { session: tx, returnDocument: 'after' });
      }
    }
    return paid;
  });
}

/** Closes a table without a payment. Food that was served but not paid for needs a manager and a reason. */
async function endWithoutPayment({ restaurantId, sessionId, reason, by, isManager }) {
  const at = new Date();
  const why = limited(reason, 500, 'Reason');
  return withTransaction(async (tx) => {
    const { session, orders } = await loadOpen({ restaurantId, sessionId, tx });
    for (const order of orders) {
      const dropped = order.items.filter((i) => !isCancelled(i) && i.status !== 'served');
      if (!dropped.length) continue;
      const items = dropped.map((i) => ({ itemId: i._id, name: i.name, variantName: i.variantName, quantity: i.quantity - (i.cancelledQty || 0), price: i.price }));
      dropped.forEach((i) => Object.assign(i, { status: 'cancelled', cancelledQty: i.quantity }));
      order.cancellations.push({ itemId: items[0].itemId, items, quantity: items.reduce((s, i) => s + i.quantity, 0), reason: 'session_ended', comment: why, at, by });
      Object.assign(order, { cancelReason: order.cancelReason || 'session_ended', cancelledAt: at });
      await recalcOrder(order).save({ session: tx });
    }
    const restaurant = await Restaurant.findById(restaurantId).session(tx);
    const { offer, offerDiscount, staffDiscount, amounts } = await priceTable({ restaurant, session, orders });
    if (amounts.total > 0) {
      if (!isManager) throw failWith(403, `₹${amounts.total} of served food is not paid. Only the owner or a manager can close this table without payment.`, { reason: 'unpaid' });
      if (why.length < 3) throw failWith(400, `₹${amounts.total} of served food is not paid. Please give a reason for closing without payment.`, { reason: 'unpaid' });
    }
    const closed = await Session.findOneAndUpdate(openFilter(session), {
      $set: {
        status: 'completed', paymentStatus: amounts.total > 0 ? 'unpaid' : 'not_required', paymentMethod: null, closedAt: at, closeReason: why || null,
        appliedOffer: offer, offerDiscount, staffDiscount,
        subtotal: amounts.subtotal, discount: amounts.discount, gst: amounts.gst, roundOff: amounts.roundOff, total: amounts.total,
      },
      $push: { billLog: { action: 'closed_without_payment', detail: why || 'Nothing to pay', by, at } },
    }, { session: tx, returnDocument: 'after' });
    if (!closed) throw failWith(409, 'This table changed a moment ago. Please check it and try again.', { reason: 'bill_changed' });
    return closed;
  });
}

async function loadPaid(restaurantId, sessionId, tx) {
  const session = await Session.findOne({ _id: sessionId, restaurantId }).session(tx);
  if (!session) throw new HttpError(404, 'Bill not found');
  if (session.paymentStatus !== 'successful') throw new HttpError(400, 'Only a paid bill can be changed this way.');
  return session;
}

/** Money given back. Gets its own credit note number and leaves the original bill as it was. */
async function refund({ restaurantId, sessionId, body, by }) {
  const at = new Date();
  const reason = limited(body.reason, 500, 'Reason');
  const method = text(body.method || 'cash').toLowerCase();
  const amount = round2(Number(body.amount));
  if (reason.length < 3) throw new HttpError(400, 'Please give a reason for the refund.');
  if (!METHODS.includes(method)) throw new HttpError(400, 'Choose how the money was given back.');
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'Enter the refund amount.');
  await ensureBillCounter(restaurantId, at, 'credit');

  return withTransaction(async (tx) => {
    const session = await loadPaid(restaurantId, sessionId, tx);
    const left = round2(session.total - (session.refundedTotal || 0));
    if (amount > left) throw new HttpError(400, `Only ₹${left} of this bill can still be refunded.`);
    const creditNote = await nextBillNumber(restaurantId, at, 'credit', tx);
    const updated = await Session.findOneAndUpdate(
      { _id: session._id, refundedTotal: session.refundedTotal || { $in: [0, null] } },
      {
        $push: {
          payments: { kind: 'refund', method, amount, ref: limited(body.ref, 100, 'Reference') || null, creditNote, gst: round2(((session.gst || 0) * amount) / session.total), reason, by, at },
          billLog: { action: 'refund', detail: `₹${amount} by ${method}, ${creditNote}: ${reason}`, by, at },
        },
        $inc: { refundedTotal: amount },
      },
      { session: tx, returnDocument: 'after' }
    );
    if (!updated) throw new HttpError(409, 'Another refund was just made on this bill. Please check it and try again.');
    if (session.customerMobile) await touchCustomer({ restaurantId, mobile: session.customerMobile, sessionId: session._id, tx, inc: { totalSpend: -amount } });
    return updated;
  });
}

/** Fixes a payment that was entered under the wrong method. The amount stays the same. */
async function correctPayment({ restaurantId, sessionId, body, by }) {
  const at = new Date();
  const reason = limited(body.reason, 500, 'Reason');
  if (reason.length < 3) throw new HttpError(400, 'Please say why the payment method is being changed.');
  return withTransaction(async (tx) => {
    const session = await loadPaid(restaurantId, sessionId, tx);
    const old = session.payments.filter((p) => p.kind === 'payment');
    const payments = readPayments(body, session.total, { at: session.paidAt, by });
    const show = (rows) => rows.map((p) => `${p.method} ₹${p.amount}`).join(' + ');
    session.payments = [...payments, ...session.payments.filter((p) => p.kind === 'refund')];
    session.paymentMethod = methodOf(payments);
    session.paymentRef = payments.length === 1 ? payments[0].ref : null;
    session.billLog.push({ action: 'payment_method_changed', detail: `${old.length ? show(old) : 'cash'} to ${show(payments)}: ${reason}`, by, at });
    return session.save({ session: tx });
  });
}

module.exports = { settle, endWithoutPayment, refund, correctPayment };
