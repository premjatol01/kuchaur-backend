const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Restaurant = require('../models/Restaurant');
const PlatformSettings = require('../models/PlatformSettings');
const RenewalRequest = require('../models/RenewalRequest');
const SubscriptionEvent = require('../models/SubscriptionEvent');
const billing = require('../services/billing');
const razorpay = require('../services/razorpay');
const { billingSettings, planState } = require('../services/access');
const { fail, handle } = require('../utils/httpError');

const who = (req) => req.user?.name || 'Super admin';
const escapeRegex = (text) => String(text).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const paging = (query) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

const monthStart = () => {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60 * 1000);
};

const sumOf = async (Model, match, field) => {
  const [row] = await Model.aggregate([{ $match: match }, { $group: { _id: null, sum: { $sum: `$${field}` }, n: { $sum: 1 } } }]);
  return { amount: billing.round2(row?.sum || 0), count: row?.n || 0 };
};

/** Restaurants whose plan and grace time are over. These stop working once the switch is on. */
async function endedRestaurants(settings) {
  const rows = await Restaurant.find({ status: 'active', 'subscription.packageName': { $exists: true, $nin: ['', null] } })
    .select('name admin.name admin.phone subscription').lean();
  const proofs = new Set((await RenewalRequest.find({ status: 'pending' }).distinct('restaurantId')).map(String));
  return rows
    .map((r) => ({
      r,
      state: planState(r.subscription, {
        graceDays: settings.graceDays,
        proofGrace: proofs.has(String(r._id)) ? r.subscription.graceUntil : null,
      }),
    }))
    .filter(({ state }) => ['expired', 'cancelled'].includes(state.status))
    .map(({ r, state }) => ({
      id: r._id, name: r.name, adminName: r.admin?.name || '', phone: r.admin?.phone || '',
      packageName: r.subscription.packageName, status: state.status, endDate: r.subscription.endDate || null,
    }))
    .sort((a, b) => new Date(b.endDate || 0) - new Date(a.endDate || 0));
}

const settingsView = (settings) => ({
  ...settings,
  razorpay: {
    configured: razorpay.isConfigured(),
    testMode: razorpay.isTestMode(),
    webhook: razorpay.hasWebhookSecret(),
    webhookPath: '/api/webhook/razorpay',
  },
});

// @route   GET /api/billing/summary
exports.getSummary = handle(async (req, res) => {
  const settings = await billingSettings();
  const now = new Date();
  const [month, all, unpaid, overdue, ended] = await Promise.all([
    sumOf(Payment, { receivedAt: { $gte: monthStart() } }, 'amount'),
    sumOf(Payment, {}, 'amount'),
    sumOf(Invoice, { status: 'issued' }, 'total'),
    sumOf(Invoice, { status: 'issued', dueAt: { $lt: now, $ne: null } }, 'total'),
    endedRestaurants(settings),
  ]);
  res.json({ success: true, data: { month, all, unpaid, overdue, ended, settings: settingsView(settings) } });
});

// @route   GET /api/billing/invoices?status=&search=&restaurantId=&page=
exports.getInvoices = handle(async (req, res) => {
  const { status, search, restaurantId } = req.query;
  const { page, limit, skip } = paging(req.query);
  const query = {};
  if (status === 'overdue') Object.assign(query, { status: 'issued', dueAt: { $lt: new Date(), $ne: null } });
  else if (['issued', 'paid', 'void'].includes(status)) query.status = status;
  if (restaurantId) query.restaurantId = String(restaurantId);
  if (search) {
    const text = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ number: text }, { restaurantName: text }];
  }
  const [data, total] = await Promise.all([
    Invoice.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Invoice.countDocuments(query),
  ]);
  res.json({ success: true, data, pagination: { page, limit, total } });
});

// @route   GET /api/billing/invoices/:id
exports.getInvoice = handle(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id).lean();
  if (!invoice) fail(404, 'Invoice not found');
  const payment = await Payment.findOne({ invoiceId: invoice._id }).lean();
  res.json({ success: true, data: { ...invoice, payment } });
});

async function findInvoice(req) {
  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) fail(404, 'Invoice not found');
  return invoice;
}

// @desc    A one-off charge, such as setup or printed standees
// @route   POST /api/billing/invoices   { restaurantId, label, amount, dueDays, note }
exports.createCustomInvoice = handle(async (req, res) => {
  const { restaurantId, label, amount, dueDays, note } = req.body;
  const restaurant = restaurantId ? await Restaurant.findById(restaurantId) : null;
  if (!restaurant) fail(404, 'Choose a restaurant');
  if (!String(label || '').trim()) fail(400, 'Write what this invoice is for');
  const value = billing.round2(amount);
  if (!Number.isFinite(value) || value <= 0) fail(400, 'Enter an amount above ₹0');
  const invoice = await billing.createInvoice({
    restaurant, kind: 'custom', lines: [{ label: label.trim(), amount: value }], note, by: who(req),
    dueAt: billing.addDays(new Date(), Math.min(90, Math.max(0, Number(dueDays) || 7))),
  });
  billing.tellRestaurant(restaurant._id, 'New invoice', `Invoice ${invoice.number} for ${billing.rupees(invoice.total)} is ready to pay.`, { invoiceId: invoice._id });
  res.status(201).json({ success: true, data: invoice, message: `Invoice ${invoice.number} created` });
});

// @desc    Preview the price and dates of a plan for a restaurant
// @route   POST /api/billing/quote
exports.getQuote = handle(async (req, res) => {
  const { restaurantId, packageId, duration, startNow, atEnd, startDate } = req.body;
  const restaurant = restaurantId ? await Restaurant.findById(restaurantId) : null;
  if (!restaurant) fail(404, 'Restaurant not found');
  const from = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? new Date(`${startDate}T00:00:00+05:30`) : null;
  const q = await billing.quote({ restaurant, packageId, duration, startNow: startNow !== false && !atEnd, atEnd: Boolean(atEnd), startDate: from, asAdmin: true });
  const { gstRate } = await billingSettings();
  res.json({ success: true, data: { kind: q.kind, isTrial: q.isTrial, price: q.price, credit: q.credit, amount: q.amount, gstRate, startsAt: q.startsAt, endsAt: q.endsAt, note: q.note } });
});

// @route   POST /api/billing/invoices/:id/pay   { method, reference }
exports.markPaid = handle(async (req, res) => {
  const method = req.body.method;
  if (!['upi', 'bank', 'cash', 'other'].includes(method)) fail(400, 'Choose how it was paid');
  let invoice = await findInvoice(req);
  if (invoice.status === 'issued' && invoice.razorpay?.linkId && razorpay.isConfigured()) invoice = await billing.syncLink(invoice);
  if (invoice.status === 'paid') fail(409, `Invoice ${invoice.number} is already paid`);
  const paid = await billing.recordPayment({ invoiceId: invoice._id, method, reference: String(req.body.reference || '').trim(), by: who(req) });
  await RenewalRequest.updateMany({ invoiceId: invoice._id, status: 'pending' }, { $set: { status: 'confirmed', reviewedAt: new Date(), reviewedBy: who(req) } });
  res.json({ success: true, data: paid, message: `Invoice ${paid.number} marked paid` });
});

// @route   POST /api/billing/invoices/:id/void   { reason }
exports.voidInvoice = handle(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) fail(400, 'Please write a reason');
  const invoice = await billing.voidInvoice(await findInvoice(req), { reason, by: who(req) });
  res.json({ success: true, data: invoice, message: `Invoice ${invoice.number} voided` });
});

// @desc    Create or return the Razorpay payment link
// @route   POST /api/billing/invoices/:id/link
exports.getLink = handle(async (req, res) => {
  const invoice = await billing.ensureLink(await findInvoice(req));
  if (invoice.status !== 'issued') fail(409, `Invoice ${invoice.number} is ${invoice.status}`);
  res.json({ success: true, data: { url: invoice.razorpay.url } });
});

// @desc    Ask Razorpay whether this invoice was paid
// @route   POST /api/billing/invoices/:id/check
exports.checkPayment = handle(async (req, res) => {
  const invoice = await findInvoice(req);
  if (!invoice.razorpay?.linkId) fail(409, 'This invoice has no payment link yet');
  const now = await billing.syncLink(invoice);
  if (now.status === 'paid') await billing.applyInvoice(now._id);
  res.json({ success: true, data: now, message: now.status === 'paid' ? `Invoice ${now.number} is paid` : 'Not paid yet' });
});

// @route   GET /api/billing/payments
exports.getPayments = handle(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const query = {};
  if (req.query.search) {
    const text = { $regex: escapeRegex(req.query.search), $options: 'i' };
    query.$or = [{ restaurantName: text }, { reference: text }];
  }
  const [data, total] = await Promise.all([
    Payment.find(query).populate('invoiceId', 'number').sort({ receivedAt: -1 }).skip(skip).limit(limit).lean(),
    Payment.countDocuments(query),
  ]);
  res.json({ success: true, data: data.map(({ invoiceId, ...p }) => ({ ...p, invoiceId: invoiceId?._id, number: invoiceId?.number })), pagination: { page, limit, total } });
});

// @route   PUT /api/billing/settings
exports.updateSettings = handle(async (req, res) => {
  const settings = (await PlatformSettings.findOne()) || new PlatformSettings({ platformName: 'KuchAur' });
  for (const key of ['invoicePrefix', 'gstRate', 'gstin', 'graceDays', 'renewalInvoiceDays']) {
    if (req.body[key] !== undefined && req.body[key] !== null) settings.set(`billing.${key}`, req.body[key]);
  }
  if (typeof req.body.enforceExpiry === 'boolean') settings.set('billing.enforceExpiry', req.body.enforceExpiry);
  if (Number(settings.billing.gstRate) > 0 && String(settings.billing.gstin || '').length !== 15) fail(400, 'Enter your 15-character GSTIN before charging GST');
  await settings.save();
  res.json({ success: true, data: settingsView(await billingSettings()), message: 'Billing settings saved' });
});

// @route   POST /api/billing/test-razorpay
exports.testRazorpay = handle(async (req, res) => {
  await razorpay.testConnection();
  res.json({ success: true, message: `Razorpay is connected${razorpay.isTestMode() ? ' in test mode' : ''}` });
});

// @route   GET /api/billing/history/:restaurantId
exports.getHistory = handle(async (req, res) => {
  const data = await SubscriptionEvent.find({ restaurantId: req.params.restaurantId }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ success: true, data });
});
