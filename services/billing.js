const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const PackageVersion = require('../models/PackageVersion');
const Subscription = require('../models/Subscription');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Counter = require('../models/Counter');
const Table = require('../models/Table');
const RenewalRequest = require('../models/RenewalRequest');
const PlatformSettings = require('../models/PlatformSettings');
const SubscriptionEvent = require('../models/SubscriptionEvent');
const razorpay = require('./razorpay');
const { DAY, billingSettings, planState } = require('./access');
const { fail } = require('../utils/httpError');
const { sendNotification } = require('../utils/notificationHelper');
const { computeTrialEligibility } = require('../utils/trialEligibility');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY);
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const showDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const isTrialPackage = (pkg) => pkg?.isTrial ?? (Number(pkg?.price || 0) === 0 && /trial/i.test(pkg?.name || ''));

const logEvent = (restaurantId, message, by = 'System') =>
  SubscriptionEvent.create({ restaurantId, message: message.slice(0, 500), by }).catch((e) => console.error('[Billing] history:', e.message));

const tellRestaurant = (restaurantId, title, message, metadata = {}) =>
  sendNotification({ recipientType: 'restaurant', restaurantId, category: 'subscription', title, message, actionUrl: '/subscription', metadata });
const tellSuperAdmin = (title, message, metadata = {}) =>
  sendNotification({ recipientType: 'super_admin', category: 'subscription', title, message, actionUrl: '/billing', metadata });

/** The exact price row for a duration. The price always comes from here, never from the browser. */
function findTier(pkg, duration) {
  const wanted = String(duration ?? '');
  const tier = (pkg.pricing || []).find((t) => t.duration === wanted || String(t.durationDays) === wanted);
  if (!tier) fail(400, `${pkg.name} is not sold for that duration. Choose another duration.`);
  return tier;
}

const orderFor = (pkg, tier, extra = {}) => ({
  packageId: pkg._id,
  packageName: pkg.name,
  version: pkg.version || 1,
  features: [...(pkg.features || [])],
  maxTables: pkg.maxTables,
  duration: tier.duration,
  durationDays: tier.durationDays,
  durationDisplay: tier.durationDisplay,
  price: Number(tier.price) || 0,
  ...extra,
});

/** Paid money that covers the days still left on the current plan. */
function unusedValue(sub, now = new Date()) {
  if (!sub?.startDate || !sub?.endDate) return 0;
  const start = new Date(sub.startDate).getTime();
  const end = new Date(sub.endDate).getTime();
  const total = end - start;
  const left = Math.min(total, end - now.getTime());
  const paid = Number(sub.paidValue ?? sub.price ?? 0);
  return total > 0 && left > 0 ? Math.floor((paid * left) / total) : 0;
}

/**
 * Works out what a plan choice costs and when it begins.
 * Same plan: adds time. Better plan: starts now, unused days are taken off the price.
 * Smaller plan: begins when the current one ends.
 */
const METHOD_NAMES = { upi: 'UPI', bank: 'bank transfer', cash: 'cash', razorpay: 'Razorpay', free: 'no charge', other: 'other' };

async function quote({ restaurant, packageId, duration, asAdmin = false, startNow = false, atEnd = false, startDate = null, now = new Date() }) {
  const pkg = await Package.findById(packageId).lean();
  if (!pkg) fail(404, 'Plan not found');
  if (pkg.status !== 'active') fail(409, `${pkg.name} is not on sale`);
  if (pkg.restaurantId && String(pkg.restaurantId) !== String(restaurant._id)) fail(404, 'Plan not found');

  const tier = findTier(pkg, duration);
  const order = orderFor(pkg, tier);
  const sub = restaurant.subscription?.toObject ? restaurant.subscription.toObject() : restaurant.subscription || {};
  const settings = await billingSettings();
  const state = planState(sub, { graceDays: settings.graceDays, now });
  const running = ['active', 'expiring', 'grace'].includes(state.status) && Boolean(sub.endDate);
  const samePlan = String(sub.packageId?._id || sub.packageId || '') === String(pkg._id);
  const result = (kind, extra = {}) => ({
    kind, order, price: order.price, credit: 0, amount: order.price,
    startsAt: now, endsAt: addDays(now, order.durationDays), isTrial: isTrialPackage(pkg), note: '', ...extra,
  });

  if (isTrialPackage(pkg)) {
    const eligible = await computeTrialEligibility(restaurant);
    if (!eligible.isEligible) fail(400, eligible.message, 'TRIAL_NOT_ELIGIBLE');
    return result('start');
  }

  const waiting = await Subscription.findOne({ restaurantId: restaurant._id, status: 'scheduled' }).lean();
  if (waiting) {
    fail(409, `${waiting.packageName} is already booked to start on ${showDate(waiting.startDate)}. Cancel that first.`, 'ALREADY_SCHEDULED');
  }

  if (startDate && new Date(startDate).getTime() > now.getTime() + 60 * 1000) {
    const from = new Date(startDate);
    order.startDate = from;
    return result('start', { startsAt: from, endsAt: addDays(from, order.durationDays), note: `Starts on ${showDate(from)}. The current plan stays until then.` });
  }

  const paidPlan = running && Number(sub.price || 0) > 0;
  if (samePlan && running) {
    const end = addDays(sub.endDate, order.durationDays);
    return result('renew', { startsAt: new Date(sub.endDate), endsAt: end, note: `Adds time after ${showDate(sub.endDate)}` });
  }
  const later = atEnd && running && state.status !== 'grace';
  if (!later && (!paidPlan || state.status === 'grace')) return result('start');

  const oldDays = Math.max(1, (new Date(sub.endDate) - new Date(sub.startDate)) / DAY);
  const oldPerDay = Number(sub.paidValue ?? sub.price) / oldDays;
  const newPerDay = order.price / order.durationDays;

  if (later || (newPerDay < oldPerDay && !startNow)) {
    const used = await Table.countDocuments({ restaurantId: restaurant._id });
    if (used > order.maxTables) {
      fail(409, `You have ${used} tables and ${pkg.name} allows ${order.maxTables}. Remove ${used - order.maxTables} first.`, 'TOO_MANY_TABLES');
    }
    const from = new Date(sub.endDate);
    order.startDate = from;
    return result('downgrade', { startsAt: from, endsAt: addDays(from, order.durationDays), note: `Starts on ${showDate(from)}, when the current plan ends` });
  }

  const unused = unusedValue(sub, now);
  if (unused > order.price && !asAdmin) {
    fail(409, `Your unused balance of ${rupees(unused)} is more than this price. Choose a longer duration.`, 'CREDIT_TOO_HIGH');
  }
  const credit = Math.min(unused, order.price);
  return result('upgrade', { credit, amount: order.price - credit, note: credit ? `${rupees(credit)} taken off for unused days on ${sub.packageName}` : '' });
}

/** April to March, in Indian time: 26-27. */
function financialYear(date = new Date()) {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${String(start).slice(-2)}-${String(start + 1).slice(-2)}`;
}

async function nextNumber(prefix) {
  const series = `${prefix}/${financialYear()}`;
  const { seq } = await Counter.findByIdAndUpdate(`invoice:${series}`, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return `${series}/${String(seq).padStart(4, '0')}`;
}

/** Creates a numbered invoice. `lines` already include any credit as a negative line. */
async function createInvoice({ restaurant, kind, order, lines, discount = 0, source = 'admin', dueAt = null, dedupeKey, note = '', by = 'System' }) {
  const [settings, platform] = await Promise.all([billingSettings(), PlatformSettings.findOne().lean()]);
  const subtotal = round2(lines.reduce((sum, l) => sum + Number(l.amount), 0));
  const off = round2(discount || 0);
  if (off < 0 || off > subtotal) fail(400, `Discount must be between ₹0 and ${rupees(subtotal)}`);
  const tax = round2(((subtotal - off) * settings.gstRate) / 100);
  const doc = {
    restaurantId: restaurant._id,
    restaurantName: restaurant.name,
    kind, order, lines, source, dueAt, note,
    subtotal,
    discount: off,
    taxRate: settings.gstRate,
    tax,
    total: round2(subtotal - off + tax),
    seller: {
      name: platform?.companyName || platform?.platformName || 'KuchAur',
      address: platform?.address || '',
      gstin: settings.gstin,
      email: platform?.supportEmail || '',
      phone: platform?.supportPhone || '',
    },
    buyer: {
      name: restaurant.name,
      contact: restaurant.admin?.name || '',
      email: restaurant.admin?.email || '',
      phone: restaurant.admin?.phone || '',
      address: [restaurant.detailedAddress?.line1, restaurant.detailedAddress?.city || restaurant.address?.city, restaurant.detailedAddress?.state || restaurant.address?.state].filter(Boolean).join(', '),
      gstin: restaurant.gstSettings?.gstNumber || '',
    },
    createdBy: by,
    ...(dedupeKey ? { dedupeKey } : {}),
  };
  if (dedupeKey && (await Invoice.exists({ dedupeKey }))) return null;
  doc.number = await nextNumber(settings.invoicePrefix);
  const invoice = await Invoice.create(doc).catch((e) => {
    if (e.code === 11000 && dedupeKey) return null;
    throw e;
  });
  if (invoice) logEvent(restaurant._id, `Invoice ${invoice.number} for ${rupees(invoice.total)} created`, by);
  return invoice;
}

function linesFor(q) {
  const label = { renew: 'Renewal', upgrade: 'Upgrade', downgrade: 'Plan change', start: 'Subscription' }[q.kind];
  return [
    { label: `${label}: ${q.order.packageName}, ${q.order.durationDisplay}`, amount: q.order.price },
    ...(q.credit ? [{ label: 'Credit for unused days on the current plan', amount: -q.credit }] : []),
  ];
}

const invoiceFromQuote = (restaurant, q, options = {}) =>
  createInvoice({ restaurant, kind: q.kind, order: q.order, lines: linesFor(q), ...options });

/** Gives an unpaid invoice a Razorpay payment page. Safe to call more than once. */
async function ensureLink(invoice, { callbackUrl, expiresAt } = {}) {
  if (invoice.status !== 'issued' || invoice.total <= 0) return invoice;
  if (invoice.razorpay?.linkId && (!invoice.razorpay.expiresAt || invoice.razorpay.expiresAt > addDays(new Date(), 1 / 144))) return invoice;
  if (invoice.razorpay?.linkId) {
    const synced = await syncLink(invoice);
    if (synced.status !== 'issued') return synced;
    if (synced.razorpay?.linkId) await razorpay.cancelLink(synced.razorpay.linkId).catch(() => {});
    await Invoice.updateOne({ _id: invoice._id, 'razorpay.linkId': invoice.razorpay.linkId }, { $unset: { 'razorpay.linkId': 1, 'razorpay.url': 1 } });
  }
  const link = await razorpay.createLink({
    amount: invoice.total,
    reference: `${invoice.number}-${Date.now().toString(36)}`,
    description: `${invoice.lines[0]?.label || 'Subscription'} (${invoice.number})`.slice(0, 200),
    name: invoice.buyer?.contact || invoice.restaurantName,
    email: invoice.buyer?.email,
    phone: invoice.buyer?.phone,
    callbackUrl,
    expiresAt,
  });
  const saved = await Invoice.findOneAndUpdate(
    { _id: invoice._id, status: 'issued', 'razorpay.linkId': { $exists: false } },
    { $set: { razorpay: { linkId: link.id, url: link.short_url, expiresAt: expiresAt || null } } },
    { returnDocument: 'after' }
  );
  if (saved) return saved;
  // Another request made a link first, so this one must not stay payable.
  await razorpay.cancelLink(link.id).catch(() => {});
  return Invoice.findById(invoice._id);
}

/** Asks Razorpay itself whether the link was paid. Never trusts the browser or webhook body. */
async function syncLink(invoice) {
  const linkId = invoice.razorpay?.linkId;
  if (!linkId || invoice.status === 'paid') return invoice;
  const link = await razorpay.getLink(linkId);
  if (link.status === 'paid') {
    if (Number(link.amount_paid) < Math.round(invoice.total * 100)) {
      tellSuperAdmin('Payment amount does not match', `${invoice.number}: received ${rupees(link.amount_paid / 100)} of ${rupees(invoice.total)}.`);
      return invoice;
    }
    const paid = (link.payments || []).find((p) => ['captured', 'paid'].includes(p.status)) || link.payments?.[0];
    return recordPayment({ invoiceId: invoice._id, method: 'razorpay', reference: paid?.payment_id || link.id, by: 'Razorpay' });
  }
  if (['expired', 'cancelled'].includes(link.status) && invoice.status === 'issued') {
    return (await Invoice.findOneAndUpdate(
      { _id: invoice._id, 'razorpay.linkId': linkId },
      { $unset: { 'razorpay.linkId': 1, 'razorpay.url': 1, 'razorpay.expiresAt': 1 } },
      { returnDocument: 'after' }
    )) || Invoice.findById(invoice._id);
  }
  return invoice;
}

/** Marks an invoice paid once and gives the restaurant what it paid for. Repeats are harmless. */
async function recordPayment({ invoiceId, method, reference = '', by = 'System', receivedAt = new Date() }) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) fail(404, 'Invoice not found');
  // Money that reached Razorpay counts even if the invoice was voided a moment earlier.
  const payable = method === 'razorpay' ? ['issued', 'void'] : ['issued'];
  if (invoice.status === 'void' && method !== 'razorpay') fail(409, `Invoice ${invoice.number} is void`);

  if (invoice.total > 0) {
    if (invoice.status === 'paid') {
      const first = await Payment.findOne({ invoiceId }).lean();
      if (method === 'razorpay' && first && first.reference !== reference) {
        tellSuperAdmin('Invoice paid twice', `${invoice.number} was already paid (${first.method} ${first.reference}). Razorpay also received ${reference}. Refund one of them.`);
      }
    } else {
      await Payment.updateOne(
        { invoiceId },
        { $setOnInsert: { invoiceId, restaurantId: invoice.restaurantId, restaurantName: invoice.restaurantName, amount: invoice.total, method, reference, receivedAt, recordedBy: by } },
        { upsert: true }
      ).catch((e) => { if (e.code !== 11000) throw e; });
    }
  }

  const claimed = await Invoice.findOneAndUpdate(
    { _id: invoiceId, status: { $in: payable } },
    { $set: { status: 'paid', paidAt: receivedAt } },
    { returnDocument: 'after' }
  );
  if (claimed) {
    logEvent(claimed.restaurantId, `Invoice ${claimed.number} paid: ${rupees(claimed.total)}${claimed.total > 0 ? `, ${METHOD_NAMES[method] || method}` : ''}`, by);
    if (claimed.total > 0) {
      tellSuperAdmin('Payment received', `${claimed.restaurantName} paid ${rupees(claimed.total)} for ${claimed.number}.`, { invoiceId });
    }
    // A manual payment must not leave a payable link behind.
    if (method !== 'razorpay' && claimed.razorpay?.linkId) razorpay.cancelLink(claimed.razorpay.linkId).catch(() => {});
  }
  await applyInvoice(invoiceId);
  return Invoice.findById(invoiceId);
}

/** Turns a paid invoice into plan time. Runs again safely if the server stopped half way. */
async function applyInvoice(invoiceId) {
  const invoice = await Invoice.findOne({ _id: invoiceId, status: 'paid', appliedAt: null });
  if (!invoice) return;
  if (invoice.kind !== 'custom') {
    const net = Math.max(0, Number(invoice.order.price || 0) - Number(invoice.discount || 0));
    await activate({ restaurantId: invoice.restaurantId, order: invoice.order.toObject(), kind: invoice.kind, paidValue: net, invoiceId: invoice._id, by: invoice.createdBy || 'System' });
  }
  await Invoice.updateOne({ _id: invoiceId, appliedAt: null }, { $set: { appliedAt: new Date() } });
}

/**
 * Writes a plan onto the restaurant. The restaurant record is the single source for access; the
 * Subscription row is a copy for the lists. One update with a check on the old end date, so two
 * payments landing together cannot overwrite each other.
 */
async function activate({ restaurantId, order, kind, paidValue = 0, invoiceId = null, isTrial = false, by = 'System' }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = new Date();
    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) fail(404, 'Restaurant not found');
    const old = restaurant.subscription || {};
    if (invoiceId && String(old.lastInvoiceId || '') === String(invoiceId)) {
      await mirrorLedger(restaurantId);
      return;
    }

    let start = now;
    if (kind === 'downgrade' && old.endDate && old.status !== 'cancelled') start = new Date(Math.max(new Date(old.endDate), now));
    else if (order.startDate && kind === 'start') start = new Date(Math.max(new Date(order.startDate), now));

    if (start.getTime() > now.getTime() + 60 * 1000) {
      const row = {
        ...ledgerFields(restaurant, order),
        startDate: start,
        endDate: addDays(start, order.durationDays),
        paidValue,
        status: 'scheduled',
        ...(invoiceId ? { invoiceId } : {}),
      };
      if (invoiceId) await Subscription.updateOne({ invoiceId }, { $setOnInsert: row }, { upsert: true });
      else await Subscription.create(row);
      logEvent(restaurantId, `${order.packageName} booked to start on ${showDate(start)}`, by);
      tellRestaurant(restaurantId, 'Plan booked', `${order.packageName} starts on ${showDate(start)}.`);
      return;
    }

    const { graceDays } = await billingSettings();
    const state = planState(old, { graceDays, now });
    const extend = kind === 'renew' && old.endDate && !state.ended && String(old.packageId) === String(order.packageId);
    const startDate = extend ? old.startDate || now : now;
    const endDate = addDays(extend ? old.endDate : now, order.durationDays);
    const subscription = {
      packageId: order.packageId,
      packageName: order.packageName,
      duration: String(order.durationDays),
      durationDisplay: order.durationDisplay,
      price: order.price,
      status: 'active',
      startDate,
      endDate,
      graceUntil: null,
      terms: { version: order.version || 1, features: order.features || [], maxTables: order.maxTables },
      paidValue: extend ? Number(old.paidValue ?? old.price ?? 0) + paidValue : paidValue,
      cancelAtEnd: false,
      ...(invoiceId ? { lastInvoiceId: invoiceId } : old.lastInvoiceId ? { lastInvoiceId: old.lastInvoiceId } : {}),
    };
    const flags = isTrial
      ? { hasUsedFreeTrial: true, trialUsedAt: restaurant.trialUsedAt || now }
      : paidValue > 0 ? { hasPaidHistory: true, firstPaidAt: restaurant.firstPaidAt || now } : {};

    const updated = await Restaurant.updateOne(
      {
        _id: restaurantId,
        'subscription.endDate': old.endDate || null,
        'subscription.lastInvoiceId': old.lastInvoiceId || null,
        ...(isTrial ? { hasUsedFreeTrial: { $ne: true } } : {}),
      },
      { $set: { subscription, ...flags } }
    );
    if (!updated.modifiedCount) {
      if (isTrial && (await Restaurant.exists({ _id: restaurantId, hasUsedFreeTrial: true }))) fail(409, 'The free trial has already been used', 'TRIAL_NOT_ELIGIBLE');
      continue;
    }

    await mirrorLedger(restaurantId);
    await voidOpenInvoices(restaurantId, { except: invoiceId, reason: `Replaced by ${order.packageName}` });
    logEvent(restaurantId, `${order.packageName} ${extend ? 'extended' : 'started'}, ends ${showDate(endDate)}`, by);
    tellRestaurant(restaurantId, extend ? 'Plan renewed' : 'Plan active', `${order.packageName} is active until ${showDate(endDate)}.`);
    return;
  }
  fail(409, 'This plan was changed by someone else at the same time. Please try again.');
}

const ledgerFields = (restaurant, order) => ({
  restaurantId: restaurant._id,
  restaurantName: restaurant.name,
  adminName: restaurant.admin?.name || '',
  adminEmail: restaurant.admin?.email || '',
  packageId: order.packageId,
  packageName: order.packageName,
  duration: order.durationDays,
  durationDisplay: order.durationDisplay,
  price: order.price || 0,
  features: order.features || [],
  maxTables: order.maxTables,
  version: order.version,
});

/**
 * One write at a time per restaurant. Razorpay's webhook and the returning customer often arrive
 * together, and two writers would each mark the other's row as replaced.
 */
const ledgerQueue = new Map();
function mirrorLedger(restaurantId) {
  const key = String(restaurantId);
  const run = (ledgerQueue.get(key) || Promise.resolve()).catch(() => {}).then(() => writeLedger(restaurantId));
  ledgerQueue.set(key, run);
  const done = () => { if (ledgerQueue.get(key) === run) ledgerQueue.delete(key); };
  run.then(done, done);
  return run;
}

/** Keeps exactly one current Subscription row per restaurant, matching the restaurant record. */
async function writeLedger(restaurantId) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  const sub = restaurant?.subscription;
  if (!sub?.packageName) return null;
  const rows = await Subscription.find({ restaurantId, status: { $nin: ['scheduled', 'replaced'] } }).sort({ createdAt: -1 });
  let packageId = sub.packageId;
  if (!packageId) {
    packageId = (await Package.findOne({ name: sub.packageName }).collation({ locale: 'en', strength: 2 }).select('_id').lean())?._id;
  }
  if (!packageId) return null;
  const start = sub.startDate || restaurant.createdAt || new Date();
  const end = sub.endDate || addDays(start, Number(sub.duration) || 30);
  const fields = {
    ...ledgerFields(restaurant, {
      packageId,
      packageName: sub.packageName,
      durationDays: Number(sub.duration) || Math.max(1, Math.round((new Date(end) - new Date(start)) / DAY)),
      durationDisplay: sub.durationDisplay,
      price: sub.price,
      features: sub.terms?.features,
      maxTables: sub.terms?.maxTables,
      version: sub.terms?.version,
    }),
    startDate: start,
    endDate: end,
    status: sub.status === 'cancelled' ? 'cancelled' : 'active',
    cancelAtEnd: Boolean(sub.cancelAtEnd),
    ...(sub.paidValue !== undefined ? { paidValue: sub.paidValue } : {}),
  };
  if (!fields.features.length) {
    fields.features = (await Package.findById(packageId).select('features').lean())?.features || [];
  }
  const same = rows.find((r) => String(r.packageId) === String(packageId) && Math.abs(new Date(r.startDate) - new Date(start)) < DAY);
  if (same) {
    same.set(fields);
    await same.save();
  }
  const row = same || (await Subscription.create(fields));
  await Subscription.updateMany(
    { restaurantId, _id: { $ne: row._id }, status: { $in: ['active', 'expiring', 'expired'] } },
    { $set: { status: 'replaced' } }
  );
  return row;
}

async function voidInvoice(invoice, { reason = '', by = 'System' } = {}) {
  if (invoice.status === 'void') return invoice;
  if (invoice.status === 'paid') fail(409, `Invoice ${invoice.number} is already paid`);
  if (invoice.razorpay?.linkId && razorpay.isConfigured()) {
    const current = await syncLink(invoice);
    if (current.status === 'paid') fail(409, `Invoice ${invoice.number} was just paid, so it cannot be voided`);
    if (current.razorpay?.linkId) await razorpay.cancelLink(current.razorpay.linkId);
  }
  const done = await Invoice.findOneAndUpdate(
    { _id: invoice._id, status: 'issued' },
    { $set: { status: 'void', voidedAt: new Date(), voidReason: reason }, $unset: { dedupeKey: 1 } },
    { returnDocument: 'after' }
  );
  if (!done) fail(409, `Invoice ${invoice.number} was changed at the same time. Refresh and try again.`);
  logEvent(invoice.restaurantId, `Invoice ${invoice.number} voided${reason ? `: ${reason}` : ''}`, by);
  return done;
}

/** Closes unpaid plan invoices that no longer make sense. Custom charges stay open. */
async function voidOpenInvoices(restaurantId, { except = null, reason, by, source } = {}) {
  const waiting = await RenewalRequest.find({ restaurantId, status: 'pending' }).distinct('invoiceId');
  const open = await Invoice.find({
    restaurantId, status: 'issued', kind: { $ne: 'custom' },
    _id: { $nin: [except, ...waiting].filter(Boolean) },
    ...(source ? { source } : {}),
  });
  for (const invoice of open) {
    await voidInvoice(invoice, { reason, by }).catch((e) => console.warn('[Billing] void:', e.message));
  }
}

/** Saves the terms a plan has now on every customer who does not have their own copy yet. */
async function freezeTerms(pkg) {
  await Restaurant.updateMany(
    { 'subscription.packageId': pkg._id, 'subscription.terms.features': { $exists: false } },
    { $set: { 'subscription.terms': { version: pkg.version || 1, features: pkg.features || [], maxTables: pkg.maxTables } } }
  );
}

const snapshotVersion = (pkg, by = '') =>
  PackageVersion.updateOne(
    { packageId: pkg._id, version: pkg.version || 1 },
    { $setOnInsert: { name: pkg.name, description: pkg.description, maxTables: pkg.maxTables, features: pkg.features, pricing: pkg.pricing, changedBy: by } },
    { upsert: true }
  );

module.exports = {
  round2, addDays, rupees, showDate, isTrialPackage, logEvent, tellRestaurant, tellSuperAdmin,
  findTier, orderFor, unusedValue, quote, financialYear, createInvoice, invoiceFromQuote,
  ensureLink, syncLink, recordPayment, applyInvoice, activate, mirrorLedger,
  voidInvoice, voidOpenInvoices, freezeTerms, snapshotVersion,
};
