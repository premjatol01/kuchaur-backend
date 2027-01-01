const Offer = require('../models/Offer');
const Session = require('../models/Session');
const { getAccess } = require('./access');
const { dayKey, weekday, addDays } = require('../utils/istTime');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (items) => items.reduce((t, i) => t + (Number(i.price) || 0) * i.quantity, 0);
const rupees = (n) => `₹${Number(round2(n)).toLocaleString('en-IN')}`;

/** True when `at` is inside the offer's dates. The end date counts until midnight in India. */
const isInDates = (offer, at = new Date()) => {
  const day = dayKey(at);
  if (offer.validity?.startDate && day < dayKey(offer.validity.startDate)) return false;
  return !(offer.validity?.endDate && day > dayKey(offer.validity.endDate));
};

const matchesItem = (offer, item) =>
  offer.menuItemId
    ? String(item.menuItemId) === String(offer.menuItemId)
    : Boolean(offer.menuItemName) && String(item.name || '').toLowerCase() === offer.menuItemName.toLowerCase();

/**
 * Checks one offer against one table bill.
 * ctx: { at, mobile, items: [{ menuItemId, name, price, quantity }], pastBills }
 */
function evaluateOffer(offer, { at = new Date(), mobile = null, items = [], pastBills = [] }) {
  const subtotal = sum(items);
  const no = (eligibilityText) => ({ isEligible: false, eligibilityText, discount: 0 });
  let base = subtotal;
  let text = 'You qualify based on your table total!';

  if (offer.type === 'low_traffic') {
    if (offer.dayType === 'day_of_week' && String(offer.dayOfWeek).toLowerCase() !== weekday(at).toLowerCase()) return no(`Valid only on ${offer.dayOfWeek}s.`);
    if (offer.dayType === 'specific_date' && String(offer.specificDate || '').slice(0, 10) !== dayKey(at)) {
      return no(offer.specificDate ? `Valid only on ${offer.specificDate}.` : 'This offer has no date set.');
    }
    if (offer.promotionMode === 'menu_item') {
      const matching = items.filter((i) => i.quantity > 0 && matchesItem(offer, i));
      if (!matching.length) return no(`Add ${offer.menuItemName || 'the offer item'} to unlock this.`);
      base = sum(matching);
      text = `Discount applies to ${offer.menuItemName || 'the offer item'}.`;
    }
  }
  if (offer.type === 'order_value' || (offer.type === 'low_traffic' && offer.promotionMode !== 'menu_item')) {
    const min = offer.minimumOrderAmount || 0;
    if (subtotal < min) return no(`Add ${rupees(min - subtotal)} more to qualify.`);
  }
  if (!mobile) return no('Please enter your mobile number to unlock this offer.');
  if (offer.type === 'repeat_order') {
    const min = offer.previousOrderAmount || 0;
    const window = offer.repeatWithinDays || 7;
    const from = addDays(at, -window);
    if (!pastBills.some((b) => new Date(b.paidAt) >= from && (b.total || 0) >= min)) {
      return no(`Needs a paid bill of ${rupees(min)} or more in the last ${window} days.`);
    }
    text = `Thanks for coming back! You qualify from your bill in the last ${window} days.`;
  }

  const value = offer.benefit?.value || 0;
  const discount = round2(Math.min(base, offer.benefit?.type === 'percentage' ? (base * value) / 100 : value));
  if (discount <= 0) return no('Add items to use this offer.');
  return { isEligible: true, eligibilityText: text, discount };
}

/** Offers the restaurant runs on this day, newest first. Empty when its plan has no offers module. */
async function runningOffers(restaurant, at = new Date()) {
  if (!(await getAccess(restaurant))?.has('offers_promos')) return [];
  const offers = await Offer.find({ restaurantId: restaurant._id, status: 'active' }).sort({ createdAt: -1 }).lean();
  return offers.filter((o) => isInDates(o, at));
}

/** Earlier paid bills of this number, without the table's current bill. */
const pastBills = (restaurantId, mobile, exceptSessionId = null) =>
  mobile
    ? Session.find({ restaurantId, customerMobile: mobile, paymentStatus: 'successful', ...(exceptSessionId ? { _id: { $ne: exceptSessionId } } : {}) })
      .sort({ paidAt: -1 }).limit(100).select('total paidAt').lean()
    : Promise.resolve([]);

/** Every running offer with whether this table qualifies, and the best one marked. */
async function evaluateAll({ restaurant, session = null, mobile = null, items = [], at = null }) {
  const when = at || session?.startedAt || new Date();
  const offers = await runningOffers(restaurant, when);
  const bills = offers.some((o) => o.type === 'repeat_order') ? await pastBills(restaurant._id, mobile, session?._id) : [];
  const rows = offers.map((offer) => ({ offer, ...evaluateOffer(offer, { at: when, mobile, items, pastBills: bills }) }));
  const best = rows.filter((r) => r.isEligible).sort((a, b) => b.discount - a.discount)[0] || null;
  return { rows, best };
}

const snapshot = (offer) => ({
  _id: offer._id, name: offer.name, type: offer.type, benefit: offer.benefit, terms: offer.terms || '',
  promotionMode: offer.promotionMode, menuItemName: offer.menuItemName,
});

/**
 * The single offer for a table bill. 'auto' takes the best one, 'manual' the diner's choice
 * while it still qualifies (otherwise the best one), 'removed' none.
 */
async function pickOffer({ restaurant, session, mobile, items, mode = 'auto', offerId = null }) {
  const none = { offer: null, discount: 0 };
  if (mode === 'removed' || !items.length) return none;
  const { rows, best } = await evaluateAll({ restaurant, session, mobile, items });
  const chosen = mode === 'manual' ? rows.find((r) => r.isEligible && String(r.offer._id) === String(offerId)) : null;
  const row = chosen || best;
  return row ? { offer: snapshot(row.offer), discount: row.discount } : none;
}

module.exports = { round2, isInDates, evaluateOffer, runningOffers, evaluateAll, pickOffer };
