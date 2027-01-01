const { round2 } = require('./offerEngine');

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const SAC_RESTAURANT = '996331';
const COMPOSITION_NOTE = 'Composition taxable person, not eligible to collect tax on supplies';

const cleanGstin = (value) => String(value || '').replace(/\s/g, '').toUpperCase();
const isGstin = (value) => GSTIN.test(cleanGstin(value));

const taxRules = (settings = {}) => {
  const enabled = Boolean(settings.enabled);
  const composition = enabled && settings.scheme === 'composition';
  return {
    enabled, composition,
    rate: enabled && !composition ? Number(settings.percentage ?? 5) || 0 : 0,
    chargeType: settings.chargeType === 'inclusive' ? 'inclusive' : 'exclusive',
    gstin: isGstin(settings.gstNumber) ? cleanGstin(settings.gstNumber) : '',
  };
};

/** The one place a table bill is added up: discount first, then CGST and SGST, then one round off. */
function computeBill({ subtotal, discount = 0, gstSettings }) {
  const { rate, chargeType } = taxRules(gstSettings);
  const gross = round2(Math.max(0, subtotal));
  const off = round2(Math.min(gross, Math.max(0, discount)));
  const net = round2(gross - off);
  const half = chargeType === 'inclusive' ? round2((net * rate) / (100 + rate) / 2) : round2((net * rate) / 200);
  const gst = round2(half * 2);
  const taxableValue = chargeType === 'inclusive' ? round2(net - gst) : net;
  const exact = round2(taxableValue + gst);
  const total = Math.round(exact);
  return { subtotal: gross, discount: off, taxableValue, rate, chargeType, cgst: half, sgst: half, gst, roundOff: round2(total - exact), total };
}

const activeQty = (item) => Math.max(0, (item.quantity || 0) - (item.cancelledQty || 0));

/** Same dish, portion and price on several orders becomes one line. */
function billLines(orders) {
  const lines = new Map();
  for (const order of orders) {
    for (const item of order.items || []) {
      const quantity = activeQty(item);
      if (!quantity) continue;
      const key = `${item.menuItemId || item.name}|${item.variantName || ''}|${item.price}`;
      const line = lines.get(key) || {
        menuItemId: item.menuItemId || null, name: item.name, variantName: item.variantName || null, price: item.price, quantity: 0, amount: 0,
      };
      line.quantity += quantity;
      line.amount = round2(line.price * line.quantity);
      lines.set(key, line);
    }
  }
  return [...lines.values()];
}

function documentType(gstSettings) {
  const rules = taxRules(gstSettings);
  if (!rules.enabled || !rules.gstin) return { type: 'receipt', title: 'Bill' };
  return rules.composition ? { type: 'bill_of_supply', title: 'Bill of Supply' } : { type: 'tax_invoice', title: 'Tax Invoice' };
}

/** Everything printed on the bill, saved with it so a reprint never changes. */
function buildBill({ restaurant, session, orders, amounts, tableName, cashier, at }) {
  const gst = restaurant.gstSettings?.toObject ? restaurant.gstSettings.toObject() : restaurant.gstSettings || {};
  const rules = taxRules(gst);
  const doc = documentType(gst);
  const address = restaurant.detailedAddress || {};
  const parts = [address.line1, address.line2, address.area, address.city, address.state, address.pincode].filter(Boolean);
  return {
    ...doc, ...amounts,
    issuedAt: at,
    seller: {
      name: restaurant.name,
      address: parts.length ? parts.join(', ') : restaurant.address?.fullAddress || '',
      state: address.state || restaurant.address?.state || '',
      phone: restaurant.contact?.primaryPhone || restaurant.admin?.phone || '',
      gstin: rules.enabled ? rules.gstin : '',
    },
    customer: { name: session.customerName || null, mobile: session.customerMobile || null },
    sessionNumber: session.sessionNumber,
    tableName,
    sac: doc.type === 'receipt' ? '' : SAC_RESTAURANT,
    note: doc.type === 'bill_of_supply' ? COMPOSITION_NOTE : '',
    offerName: session.offerDiscount > 0 ? session.appliedOffer?.name || null : null,
    lines: billLines(orders),
    cashier,
  };
}

module.exports = { computeBill, billLines, buildBill, documentType, taxRules, isGstin, cleanGstin, activeQty };
