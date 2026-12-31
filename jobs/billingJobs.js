const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const Subscription = require('../models/Subscription');
const Invoice = require('../models/Invoice');
const Counter = require('../models/Counter');
const RenewalRequest = require('../models/RenewalRequest');
const billing = require('../services/billing');
const razorpay = require('../services/razorpay');
const { DAY, billingSettings } = require('../services/access');
const { ensurePackagesSynced } = require('../constants/packagesCatalog');

const EVERY = 5 * 60 * 1000;

/** True only for the first caller with this key, so nothing is sent twice, even on two servers. */
async function once(key) {
  try {
    await Counter.create({ _id: `once:${key}`, seq: 1 });
    return true;
  } catch (e) {
    if (e.code === 11000) return false;
    throw e;
  }
}

/** Finishes invoices that were paid but not applied because the server stopped in between. */
async function finishPaid() {
  const ids = await Invoice.find({ status: 'paid', appliedAt: null, paidAt: { $lt: new Date(Date.now() - 60 * 1000) } }).limit(50).distinct('_id');
  for (const id of ids) await billing.applyInvoice(id);
}

/** Catches Razorpay payments whose webhook never arrived. */
async function checkOnlinePayments() {
  if (!razorpay.isConfigured()) return;
  const open = await Invoice.find({ status: 'issued', 'razorpay.linkId': { $exists: true } }).sort({ updatedAt: 1 }).limit(40);
  for (const invoice of open) {
    await billing.syncLink(invoice).catch((e) => console.warn('[Billing] check:', invoice.number, e.message));
    await Invoice.updateOne({ _id: invoice._id }, { $currentDate: { updatedAt: true } });
  }
}

/** Closes checkouts that nobody paid within two days. */
async function closeOldCheckouts(now) {
  const waiting = await RenewalRequest.find({ status: 'pending' }).distinct('invoiceId');
  const old = await Invoice.find({ status: 'issued', source: 'checkout', _id: { $nin: waiting.filter(Boolean) }, createdAt: { $lt: billing.addDays(now, -2) } }).limit(50);
  for (const invoice of old) await billing.voidInvoice(invoice, { reason: 'Not paid in time' }).catch((e) => console.warn('[Billing] close:', e.message));
}

/** Starts plans that were booked for a later date. */
async function startScheduled(now) {
  const due = await Subscription.find({ status: 'scheduled', startDate: { $lte: now } }).limit(100);
  for (const row of due) {
    const pkg = await Package.findById(row.packageId).select('version').lean();
    const order = {
      packageId: row.packageId, packageName: row.packageName, version: row.version || pkg?.version || 1,
      features: row.features, maxTables: row.maxTables, durationDays: row.duration, durationDisplay: row.durationDisplay, price: row.price,
    };
    await billing.activate({ restaurantId: row.restaurantId, order, kind: 'start', paidValue: row.paidValue || 0, invoiceId: row.invoiceId || row._id });
    await Subscription.updateOne({ _id: row._id, status: 'scheduled' }, { $set: { status: 'replaced' } });
  }
}

/** Renewal invoice before the end date, then reminders at 7, 3 and 1 days. */
async function renewals(now) {
  const { renewalInvoiceDays } = await billingSettings();
  const window = Math.max(7, renewalInvoiceDays);
  const soon = await Restaurant.find({
    status: 'active',
    'subscription.status': { $ne: 'cancelled' },
    'subscription.endDate': { $gt: now, $lte: billing.addDays(now, window) },
  });
  for (const restaurant of soon) {
    const sub = restaurant.subscription;
    if (sub.cancelAtEnd || (await Subscription.exists({ restaurantId: restaurant._id, status: 'scheduled' }))) continue;
    const daysLeft = Math.ceil((sub.endDate - now) / DAY);
    const key = `${restaurant._id}:${sub.endDate.toISOString().slice(0, 10)}`;
    const pkg = sub.packageId ? await Package.findById(sub.packageId).lean() : null;

    if (pkg && !billing.isTrialPackage(pkg) && daysLeft <= renewalInvoiceDays && !(await Invoice.exists({ dedupeKey: `renew:${key}` }))) {
      // A retired plan or a removed duration cannot renew by itself; the reminder still goes out.
      const q = await billing.quote({ restaurant, packageId: pkg._id, duration: sub.duration }).catch(() => null);
      if (q?.kind === 'renew') {
        const invoice = await billing.invoiceFromQuote(restaurant, q, { source: 'renewal', dueAt: sub.endDate, dedupeKey: `renew:${key}` });
        if (invoice) billing.tellRestaurant(restaurant._id, 'Renewal invoice ready', `Pay ${billing.rupees(invoice.total)} before ${billing.showDate(sub.endDate)} to keep ${sub.packageName}.`, { invoiceId: invoice._id });
      }
    }

    const step = [1, 3, 7].find((d) => daysLeft <= d);
    if (step && (await once(`reminder:${key}:${step}`))) {
      await billing.tellRestaurant(restaurant._id, 'Your plan ends soon', `${sub.packageName} ends on ${billing.showDate(sub.endDate)}. Renew it from the Subscription page.`);
    }
  }
}

/** Tells both sides once when a plan ends. Only looks back two days, so old expiries stay quiet. */
async function endedPlans(now) {
  const ended = await Restaurant.find({
    status: 'active', 'subscription.status': { $ne: 'cancelled' },
    'subscription.endDate': { $lte: now, $gt: billing.addDays(now, -2) },
  }).select('name subscription').lean();
  const { graceDays } = await billingSettings();
  for (const r of ended) {
    if (!(await once(`ended:${r._id}:${new Date(r.subscription.endDate).toISOString().slice(0, 10)}`))) continue;
    const grace = graceDays ? ` You have ${graceDays} more ${graceDays === 1 ? 'day' : 'days'} to renew.` : '';
    await billing.tellRestaurant(r._id, 'Your plan has ended', `${r.subscription.packageName} ended on ${billing.showDate(r.subscription.endDate)}.${grace}`);
    await billing.tellSuperAdmin('Plan ended', `${r.name}: ${r.subscription.packageName} ended on ${billing.showDate(r.subscription.endDate)}.`, { restaurantId: r._id });
  }
}

/** Keeps the saved status right for lists and filters. Access itself always reads the dates. */
async function markExpired(now) {
  const { graceDays } = await billingSettings();
  await Restaurant.updateMany(
    { 'subscription.status': { $in: ['active', 'expiring', 'pending'] }, 'subscription.endDate': { $lte: billing.addDays(now, -graceDays) } },
    { $set: { 'subscription.status': 'expired' } }
  );
}

let running = false;

async function runBillingJobs() {
  if (running) return;
  running = true;
  try {
    await ensurePackagesSynced();
    const now = new Date();
    for (const job of [finishPaid, checkOnlinePayments, startScheduled, renewals, endedPlans, markExpired, closeOldCheckouts]) {
      await job(now).catch((e) => console.error(`[Billing] ${job.name}:`, e.message));
    }
  } catch (e) {
    console.error('[Billing] jobs:', e.message);
  } finally {
    running = false;
  }
}

function startBillingJobs() {
  if (process.env.BILLING_JOBS === 'off') return;
  setTimeout(runBillingJobs, 15 * 1000).unref();
  setInterval(runBillingJobs, EVERY).unref();
}

module.exports = { runBillingJobs, startBillingJobs };
