const razorpay = require('./razorpay');
const billing = require('./billing');
const { fail } = require('../utils/httpError');

/**
 * Super admin gives a restaurant a plan. `mode` says how it is paid:
 * paid: money already received, record it. invoice: send a bill, the plan starts once it is paid.
 * free: no charge.
 */
async function sellPlan({ restaurant, packageId, duration, startDate, startNow = false, atEnd = false, mode = 'paid', method = 'other', reference = '', discount = 0, note = '', by }) {
  if (!['paid', 'invoice', 'free'].includes(mode)) fail(400, 'Choose how this plan is paid');
  const q = await billing.quote({ restaurant, packageId, duration, startDate, startNow, atEnd, asAdmin: true });

  if (q.isTrial) {
    await billing.activate({ restaurantId: restaurant._id, order: q.order, kind: 'start', isTrial: true, by });
    return { quote: q, message: `Free trial started for ${restaurant.name}` };
  }
  if (mode === 'free') {
    await billing.activate({ restaurantId: restaurant._id, order: q.order, kind: q.kind, paidValue: 0, by });
    return { quote: q, message: `${q.order.packageName} given to ${restaurant.name} at no charge` };
  }

  const invoice = await billing.invoiceFromQuote(restaurant, q, {
    discount, note, by, source: 'admin',
    dueAt: billing.addDays(new Date(), 7),
  });
  if (mode === 'paid' || invoice.total === 0) {
    await billing.recordPayment({ invoiceId: invoice._id, method, reference, by });
    return { quote: q, invoice, message: `${q.order.packageName} ${q.startsAt > new Date(Date.now() + 60000) && q.kind !== 'renew' ? 'booked' : 'active'} for ${restaurant.name}. Invoice ${invoice.number} marked paid.` };
  }
  let linkNote = '';
  if (razorpay.isConfigured()) {
    await billing.ensureLink(invoice).catch((e) => { linkNote = ` The payment link failed: ${e.message}`; });
  }
  billing.tellRestaurant(restaurant._id, 'New invoice', `Invoice ${invoice.number} for ${billing.rupees(invoice.total)} is ready to pay.`, { invoiceId: invoice._id });
  return { quote: q, invoice, message: `Invoice ${invoice.number} sent to ${restaurant.name}. The plan starts when it is paid.${linkNote}` };
}

module.exports = { sellPlan };
