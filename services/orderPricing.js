const mongoose = require('mongoose');
const MenuItem = require('../models/MenuItem');
const Combo = require('../models/Combo');
const MenuCategory = require('../models/MenuCategory');

const MAX_LINES = 100;
const DINER_MAX_QTY = 50;
const STAFF_MAX_QTY = 1000;

class PricingError extends Error {
  constructor(errorType, message, items = [], status = 409) {
    super(message);
    Object.assign(this, { errorType, items, status });
  }
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * Turns what a browser sent into order lines with the name and price from the menu.
 * Throws when a dish is gone, or when a price the diner saw is no longer the price.
 */
async function priceItems(restaurantId, input, { staff = false } = {}) {
  if (!Array.isArray(input) || input.length === 0) throw new PricingError('CART_EMPTY', 'Add at least one item to the order.', [], 400);
  if (input.length > MAX_LINES) throw new PricingError('TOO_MANY_ITEMS', `One order can hold up to ${MAX_LINES} different items.`, [], 400);

  const maxQty = staff ? STAFF_MAX_QTY : DINER_MAX_QTY;
  const wanted = input.map((line) => {
    const quantity = Number(line?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQty) {
      throw new PricingError('BAD_QUANTITY', `Each item quantity must be between 1 and ${maxQty.toLocaleString('en-IN')}.`, [], 400);
    }
    const id = String(line.menuItemId || line.id || line._id || '');
    return { id: mongoose.isValidObjectId(id) ? id : null, line, quantity };
  });

  const ids = wanted.map((w) => w.id).filter(Boolean);
  const [items, combos] = await Promise.all([
    MenuItem.find({ _id: { $in: ids }, restaurantId }).lean(),
    Combo.find({ _id: { $in: ids }, restaurantId }).lean(),
  ]);
  const hidden = new Set(
    (await MenuCategory.find({ _id: { $in: items.map((i) => i.categoryId).filter(Boolean) }, restaurantId, status: { $ne: 'active' } }).select('_id').lean()).map((c) => String(c._id))
  );
  const byId = new Map([...items, ...combos.map((c) => ({ ...c, isCombo: true }))].map((d) => [String(d._id), d]));

  const gone = [];
  const changed = [];
  const lines = wanted.map(({ id, line, quantity }) => {
    const doc = id && byId.get(id);
    const label = String(line.title || line.name || doc?.name || 'An item').slice(0, 120);
    if (!doc || doc.status !== 'available' || (!staff && hidden.has(String(doc.categoryId)))) {
      gone.push(label);
      return null;
    }
    let price = doc.price;
    let variantName = null;
    if (doc.hasVariants && doc.variants?.length) {
      const asked = line.variantName || line.portion;
      const variant = asked
        ? doc.variants.find((v) => same(v.name, asked))
        : doc.variants.find((v) => v.isDefault) || doc.variants[0];
      if (!variant || variant.status === 'unavailable') {
        gone.push(asked ? `${doc.name} (${asked})` : doc.name);
        return null;
      }
      price = variant.price;
      variantName = variant.name;
    }
    if (line.price !== undefined && Math.abs(Number(line.price) - price) > 0.009) {
      changed.push({ name: doc.name, variantName, price });
    }
    return {
      menuItemId: doc._id, name: doc.name, variantName, price, quantity,
      isCombo: Boolean(doc.isCombo), imageUrl: String(doc.image || '').startsWith('data:') ? '' : doc.image || '',
      cancelledQty: 0, status: 'pending',
    };
  });

  if (gone.length) {
    throw new PricingError('ITEM_UNAVAILABLE', `${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} not available right now. Please remove ${gone.length === 1 ? 'it' : 'them'} and try again.`, gone);
  }
  if (changed.length) {
    throw new PricingError('PRICE_CHANGED', `The price of ${changed.map((c) => c.name).join(', ')} has changed. Please check the new total and order again.`, changed);
  }
  return lines;
}

module.exports = { priceItems, PricingError };
