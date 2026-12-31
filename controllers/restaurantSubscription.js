const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const {
  BILLING_DURATIONS,
  TRIAL_DURATION,
  ensurePackagesSynced,
} = require('../constants/packagesCatalog');
const { sendNotification } = require('../utils/notificationHelper');
const Subscription = require('../models/Subscription');
const RenewalRequest = require('../models/RenewalRequest');
const SubscriptionTicket = require('../models/SubscriptionTicket');
const PlatformSettings = require('../models/PlatformSettings');
const Invoice = require('../models/Invoice');
const { computeTrialEligibility } = require('../utils/trialEligibility');
const { getAccess, billingSettings } = require('../services/access');
const { subscriptionView } = require('../services/subscriptionView');
const billing = require('../services/billing');
const razorpay = require('../services/razorpay');
const { fail, handle } = require('../utils/httpError');

const GRACE_WINDOW_HOURS = 72;

const who = (req) => req.user?.name || 'Restaurant';

const openInvoiceFields = 'number kind status source lines subtotal discount taxRate tax total issuedAt dueAt paidAt seller buyer razorpay.url order.packageName order.durationDisplay createdAt';

// @desc    Plan, modules, plans on sale, invoices, payment settings and tickets
// @route   GET /api/restaurant/subscription
exports.getSubscriptionOverview = handle(async (req, res) => {
  const restaurantId = req.user.restaurantId;
  await ensurePackagesSynced();
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) fail(404, 'Restaurant not found');

  const [access, packages, settings, history, tickets, trialEligibility, invoices, scheduled, settingsBilling] = await Promise.all([
    getAccess(restaurant),
    Package.find({ status: 'active', $or: [{ restaurantId: null }, { restaurantId }] }).sort({ price: 1, createdAt: 1 }).lean(),
    PlatformSettings.findOne({}).lean(),
    RenewalRequest.find({ restaurantId }).sort({ createdAt: -1 }).lean(),
    SubscriptionTicket.find({ restaurantId }).sort({ createdAt: -1 }).lean(),
    computeTrialEligibility(restaurant),
    Invoice.find({ restaurantId }).select(openInvoiceFields).sort({ createdAt: -1 }).limit(50).lean(),
    Subscription.findOne({ restaurantId, status: 'scheduled' }).select('packageName startDate endDate durationDisplay').lean(),
    billingSettings(),
  ]);

  const pendingPayment = history.find((h) => h.status === 'pending') || null;
  const rawSub = restaurant.subscription ? restaurant.subscription.toObject() : {};
  const hoursLeft = access.graceUntil ? Math.max(1, Math.ceil((access.graceUntil - Date.now()) / (60 * 60 * 1000))) : 0;

  res.json({
    success: true,
    data: {
      restaurant: {
        id: restaurant._id,
        name: restaurant.name,
        adminName: restaurant.admin?.name || req.user.name,
        adminEmail: restaurant.admin?.email || req.user.email,
        adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || '',
      },
      subscription: { ...rawSub, ...subscriptionView(access), graceHoursRemaining: hoursLeft, scheduled },
      trialEligibility,
      packages,
      durations: BILLING_DURATIONS,
      trialDuration: TRIAL_DURATION,
      onlinePayment: razorpay.isConfigured(),
      gstRate: settingsBilling.gstRate,
      paymentConfig: {
        paymentQrUrl: settings?.paymentQrUrl || null,
        paymentUpiId: settings?.paymentUpiId || 'kuchaur@upi',
        paymentAccountName: settings?.paymentAccountName || 'KuchAur Technologies',
        paymentBankDetails: settings?.paymentBankDetails || '',
        paymentInstructions: settings?.paymentInstructions || 'Scan the QR code, pay the amount, and upload the screenshot with transaction reference / UTR number.',
      },
      invoices,
      hasPendingPayment: Boolean(pendingPayment),
      pendingPayment,
      latestRejectedRequest: !pendingPayment && history[0]?.status === 'rejected' ? history[0] : null,
      history,
      tickets,
    },
  });
});

async function ownRestaurant(req) {
  const restaurant = await Restaurant.findById(req.user.restaurantId);
  if (!restaurant) fail(404, 'Restaurant not found');
  return restaurant;
}

async function noPendingProof(restaurantId) {
  if (await RenewalRequest.exists({ restaurantId, status: 'pending' })) {
    fail(409, 'Your last payment is still being checked. Please wait for that first.');
  }
}

const quoteView = (q, gstRate) => {
  const tax = billing.round2((q.amount * gstRate) / 100);
  return {
    kind: q.kind, isTrial: q.isTrial, packageName: q.order.packageName, durationDisplay: q.order.durationDisplay,
    price: q.price, credit: q.credit, gstRate, tax, total: billing.round2(q.amount + tax),
    startsAt: q.startsAt, endsAt: q.endsAt, note: q.note,
  };
};

// @desc    What a plan would cost right now
// @route   POST /api/restaurant/subscription/quote   { packageId, duration }
exports.getQuote = handle(async (req, res) => {
  const restaurant = await ownRestaurant(req);
  const q = await billing.quote({ restaurant, packageId: req.body.packageId, duration: req.body.duration });
  const { gstRate } = await billingSettings();
  res.json({ success: true, data: quoteView(q, gstRate) });
});

async function startTrial(req, res, restaurant, q) {
  await billing.activate({ restaurantId: restaurant._id, order: q.order, kind: 'start', isTrial: true, by: who(req) });
  billing.tellSuperAdmin('Free trial started', `${restaurant.name} started a free trial.`, { restaurantId: restaurant._id });
  res.json({ success: true, data: { activated: true }, message: `Your free trial is active for ${q.order.durationDays} days` });
}

/** Uses the invoice already open for this exact choice, or makes one and closes older checkouts. */
async function checkoutInvoice(restaurant, q, by) {
  const { gstRate } = await billingSettings();
  const total = quoteView(q, gstRate).total;
  const open = await Invoice.findOne({
    restaurantId: restaurant._id, status: 'issued', kind: q.kind, total,
    'order.packageId': q.order.packageId, 'order.durationDays': q.order.durationDays, 'order.version': q.order.version,
  }).sort({ createdAt: -1 });
  if (open) return open;
  await billing.voidOpenInvoices(restaurant._id, { source: 'checkout', reason: 'Another plan was chosen', by });
  return billing.invoiceFromQuote(restaurant, q, { source: 'checkout', by });
}

function returnUrl(req, invoiceId) {
  const base = process.env.RESTAURANT_ADMIN_URL || req.headers.origin;
  return base ? `${base.replace(/\/+$/, '')}/subscription?invoice=${invoiceId}` : undefined;
}

// @desc    Start paying for a plan on Razorpay
// @route   POST /api/restaurant/subscription/checkout   { packageId, duration }
exports.checkout = handle(async (req, res) => {
  const restaurant = await ownRestaurant(req);
  await noPendingProof(restaurant._id);
  const q = await billing.quote({ restaurant, packageId: req.body.packageId, duration: req.body.duration });
  if (q.isTrial) return startTrial(req, res, restaurant, q);
  if (q.amount > 0 && !razorpay.isConfigured()) fail(409, 'Online payment is not available yet. Pay by UPI and upload the screenshot instead.', 'RAZORPAY_NOT_SET');

  const invoice = await checkoutInvoice(restaurant, q, who(req));
  if (invoice.total === 0) {
    await billing.recordPayment({ invoiceId: invoice._id, method: 'other', by: who(req) });
    return res.json({ success: true, data: { activated: true, invoiceId: invoice._id }, message: `${q.order.packageName} is active` });
  }
  await payLink(req, res, invoice);
});

async function payLink(req, res, invoice) {
  const expiresAt = invoice.source === 'checkout' ? new Date(Date.now() + 24 * 60 * 60 * 1000) : undefined;
  const ready = await billing.ensureLink(invoice, { callbackUrl: returnUrl(req, invoice._id), expiresAt });
  if (ready.status === 'paid') return res.json({ success: true, data: { activated: true, invoiceId: ready._id }, message: 'This invoice is already paid' });
  if (!ready.razorpay?.url) fail(409, 'This invoice can no longer be paid. Choose the plan again.');
  res.json({ success: true, data: { url: ready.razorpay.url, invoiceId: ready._id } });
}

async function ownInvoice(req) {
  const invoice = await Invoice.findOne({ _id: req.params.id, restaurantId: req.user.restaurantId });
  if (!invoice) fail(404, 'Invoice not found');
  return invoice;
}

// @desc    Open the payment page of an invoice
// @route   POST /api/restaurant/subscription/invoices/:id/pay
exports.payInvoice = handle(async (req, res) => {
  const invoice = await ownInvoice(req);
  if (invoice.status === 'void') fail(409, 'This invoice was cancelled');
  await noPendingProof(req.user.restaurantId);
  await payLink(req, res, invoice);
});

// @desc    Check with Razorpay after the restaurant comes back from the payment page
// @route   POST /api/restaurant/subscription/invoices/:id/verify
exports.verifyInvoice = handle(async (req, res) => {
  const invoice = await billing.syncLink(await ownInvoice(req));
  if (invoice.status === 'paid') await billing.applyInvoice(invoice._id);
  res.json({ success: true, data: { status: invoice.status, number: invoice.number }, message: invoice.status === 'paid' ? 'Payment received' : 'Payment not received yet' });
});

// @desc    Pay by UPI and send the screenshot for checking
// @route   POST /api/restaurant/subscription/payment
exports.submitPaymentProof = handle(async (req, res) => {
  const restaurant = await ownRestaurant(req);
  const restaurantId = restaurant._id;
  await noPendingProof(restaurantId);
  const { packageId, duration, durationDays, invoiceId, transactionRef, userNote } = req.body;

  let invoice;
  if (invoiceId) {
    invoice = await Invoice.findOne({ _id: invoiceId, restaurantId, status: 'issued' });
    if (!invoice) fail(404, 'This invoice is no longer open');
  } else {
    // The plan and price come from the server. Amounts sent by the browser are ignored.
    const q = await billing.quote({ restaurant, packageId, duration: duration || durationDays });
    if (q.isTrial) return startTrial(req, res, restaurant, q);
    if (!req.file && q.amount > 0) fail(400, 'Please upload your payment screenshot.');
    invoice = await checkoutInvoice(restaurant, q, who(req));
    if (invoice.total === 0) {
      await billing.recordPayment({ invoiceId: invoice._id, method: 'other', by: who(req) });
      return res.json({ success: true, data: { activated: true }, message: `${q.order.packageName} is active` });
    }
  }
  if (!req.file) fail(400, 'Please upload your payment screenshot.');

  const screenshotUrl = req.file.fileUrl || `/uploads/subscription-proofs/${req.file.filename}`;
  const graceUntil = new Date(Date.now() + GRACE_WINDOW_HOURS * 60 * 60 * 1000);
  const renewal = await RenewalRequest.create({
    restaurantId,
    restaurantName: restaurant.name,
    adminName: restaurant.admin?.name || req.user.name,
    adminEmail: restaurant.admin?.email || req.user.email,
    adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || '',
    packageId: invoice.order?.packageId || null,
    invoiceId: invoice._id,
    planName: invoice.order?.packageName || invoice.lines[0]?.label || 'Invoice',
    duration: invoice.order?.duration,
    durationDays: invoice.order?.durationDays || 30,
    durationDisplay: invoice.order?.durationDisplay,
    amount: invoice.total,
    transactionRef: (transactionRef || '').trim(),
    screenshotUrl,
    screenshot: { name: req.file.originalname, size: req.file.size, type: req.file.mimetype, url: screenshotUrl },
    requestType: { renew: 'renew', upgrade: 'upgrade' }[invoice.kind] || 'buy',
    userNote: (userNote || '').trim(),
    graceUntil,
    status: 'pending',
  });
  await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'subscription.graceUntil': graceUntil } });

  sendNotification({
    recipientType: 'super_admin',
    category: 'subscription',
    title: 'New Subscription Payment Proof',
    message: `${restaurant.name} submitted payment proof of ₹${renewal.amount} for ${renewal.planName}.`,
    actionUrl: '/subscriptions',
    metadata: { renewalId: renewal._id, restaurantId, amount: renewal.amount },
  });

  res.status(201).json({
    success: true,
    data: renewal,
    graceHours: GRACE_WINDOW_HOURS,
    graceUntil,
    message: `Screenshot sent. Your service stays on for ${GRACE_WINDOW_HOURS} hours while we check the payment.`,
  });
});

// @desc    Raise a support ticket / note regarding subscription
// @route   POST /api/restaurant/subscription/ticket
// @access  Private (Restaurant Admin)
exports.createTicket = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const { subject, message, paymentRequestId } = req.body;
    if (!subject || !subject.trim()) {
      return res.status(400).json({ success: false, message: 'Ticket subject is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Ticket message is required' });
    }

    const count = await SubscriptionTicket.countDocuments();
    const ticketNumber = `TKT-${1000 + count + 1}`;

    const ticket = await SubscriptionTicket.create({
      ticketNumber,
      restaurantId,
      restaurantName: restaurant.name,
      adminName: restaurant.admin?.name || req.user.name,
      adminEmail: restaurant.admin?.email || req.user.email,
      adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || '',
      subject: subject.trim(),
      message: message.trim(),
      paymentRequestId: paymentRequestId || null,
      status: 'open'
    });

    sendNotification({
      recipientType: 'super_admin',
      category: 'ticket',
      title: `Support Ticket: ${ticketNumber}`,
      message: `${restaurant.name}: "${ticket.subject}"`,
      actionUrl: '/subscriptions',
      metadata: { ticketId: ticket._id, restaurantId: restaurant._id }
    }).catch((err) => console.error(err?.message));

    res.status(201).json({
      success: true,
      data: ticket,
      message: `Ticket ${ticketNumber} raised successfully. Super admin will review it.`
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get support tickets for restaurant
// @route   GET /api/restaurant/subscription/tickets
// @access  Private (Restaurant Admin)
exports.getTickets = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const tickets = await SubscriptionTicket.find({ restaurantId }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: tickets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
