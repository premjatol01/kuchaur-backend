const { Types } = require('mongoose');
const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const Module = require('../models/Module');
const ModuleException = require('../models/ModuleException');
const PlatformSettings = require('../models/PlatformSettings');
const RenewalRequest = require('../models/RenewalRequest');
const { MODULES, byKey, ensureModulesSynced } = require('../constants/modulesCatalog');

const DAY = 24 * 60 * 60 * 1000;
const BILLING_DEFAULTS = {
  invoicePrefix: 'KA',
  gstRate: 0,
  gstin: '',
  graceDays: 3,
  renewalInvoiceDays: 7,
  enforceExpiry: false,
};

async function billingSettings() {
  const settings = await PlatformSettings.findOne().select('billing').lean();
  return { ...BILLING_DEFAULTS, ...(settings?.billing || {}) };
}

/**
 * Where a restaurant's plan stands right now, worked out from its dates.
 * `proofGrace` is the extra time given while a payment screenshot waits for review.
 */
function planState(sub, { graceDays = 0, proofGrace = null, now = new Date() } = {}) {
  const base = { daysRemaining: 0, graceUntil: null, ended: false };
  if (!sub || (!sub.packageName && !sub.packageId)) return { ...base, status: 'none', ended: true };
  if (sub.status === 'cancelled') return { ...base, status: 'cancelled', ended: true };
  if (!sub.endDate) return { ...base, status: 'active', daysRemaining: null };

  const end = new Date(sub.endDate);
  if (sub.startDate && new Date(sub.startDate) > now) return { ...base, status: 'scheduled', ended: true };
  if (end > now) {
    const daysRemaining = Math.ceil((end - now) / DAY);
    return { ...base, status: daysRemaining <= 7 ? 'expiring' : 'active', daysRemaining };
  }
  const graceEnd = new Date(Math.max(end.getTime() + graceDays * DAY, proofGrace ? new Date(proofGrace).getTime() : 0));
  if (graceEnd > now) return { ...base, status: 'grace', graceUntil: graceEnd };
  return { ...base, status: 'expired', ended: true };
}

const FALLBACK_TABLES = [['starter', 10], ['pro', 35], ['enterprise', 100]];

/** What the restaurant bought: its own saved terms first, then the live plan for older records. */
function planTerms(sub, pkg) {
  const own = sub?.terms;
  const name = sub?.packageName || pkg?.name || '';
  const guess = FALLBACK_TABLES.find(([word]) => name.toLowerCase().includes(word));
  return {
    features: (own?.features || pkg?.features || []).filter((k) => byKey[k]),
    maxTables: own?.maxTables || pkg?.maxTables || (guess ? guess[1] : 15),
    version: own?.version || pkg?.version || 1,
  };
}

/**
 * The one place that decides which modules a restaurant can use. Order: plan, then the
 * restaurant's own exceptions, then maintenance, then modules whose requirement is off.
 */
function computeModules({ features, exceptions = [], modules, serviceOff = false, now = new Date() }) {
  const inPlan = new Set(features);
  const exception = Object.fromEntries(
    exceptions.filter((e) => !e.until || new Date(e.until) > now).map((e) => [e.moduleKey, e])
  );
  const list = modules.map((m) => {
    const ex = exception[m.key];
    let available = inPlan.has(m.key);
    let reason = available ? '' : 'plan';
    let message = available ? '' : 'Not included in your plan';
    if (ex) {
      available = ex.mode === 'allow';
      reason = available ? '' : 'blocked';
      message = available ? '' : 'Switched off for your restaurant by KuchAur support';
    }
    if (available && m.maintenance) {
      available = false;
      reason = 'maintenance';
      message = m.maintenanceNote || 'Under maintenance. Please check back soon.';
    }
    if (serviceOff) {
      available = false;
      reason = 'ended';
      message = 'Your plan has ended. Renew it to continue.';
    }
    return {
      key: m.key, name: m.name, description: m.description, group: m.group,
      available, reason, message, inPlan: inPlan.has(m.key), exception: ex ? ex.mode : null,
    };
  });

  const byListKey = Object.fromEntries(list.map((m) => [m.key, m]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of list) {
      const missing = m.available && (byKey[m.key]?.needs || []).find((n) => !byListKey[n]?.available);
      if (missing) {
        Object.assign(m, { available: false, reason: 'needs', message: `Needs ${byListKey[missing]?.name || missing}` });
        changed = true;
      }
    }
  }
  return list;
}

async function getAccess(restaurantOrId, given = {}) {
  await ensureModulesSynced();
  // An ObjectId also has an `_id`, so check the type instead.
  const isId = typeof restaurantOrId === 'string' || restaurantOrId instanceof Types.ObjectId;
  const restaurant = !isId
    ? restaurantOrId
    : await Restaurant.findById(restaurantOrId).select('name subscription').lean();
  if (!restaurant) return null;

  const sub = restaurant.subscription?.toObject ? restaurant.subscription.toObject() : restaurant.subscription || {};
  const pkgRef = sub.packageId;
  const [settings, modules, exceptions, pkg] = await Promise.all([
    given.settings || billingSettings(),
    given.modules || Module.find().sort({ sort: 1 }).lean(),
    ModuleException.find({ restaurantId: restaurant._id }).lean(),
    pkgRef?.features
      ? pkgRef
      : pkgRef
        ? Package.findById(pkgRef).lean()
        : sub.packageName
          ? Package.findOne({ name: sub.packageName }).collation({ locale: 'en', strength: 2 }).lean()
          : null,
  ]);

  let proofGrace = null;
  if (sub.graceUntil && new Date(sub.graceUntil) > new Date()) {
    const waiting = await RenewalRequest.exists({ restaurantId: restaurant._id, status: 'pending' });
    if (waiting) proofGrace = sub.graceUntil;
  }
  const state = planState(sub, { graceDays: settings.graceDays, proofGrace });
  const terms = planTerms(sub, pkg);
  if (state.status === 'none') terms.features = MODULES.filter((m) => m.base).map((m) => m.key);
  const serviceOff = state.ended && settings.enforceExpiry;
  const list = computeModules({ features: terms.features, exceptions, modules, serviceOff });

  return {
    ...state,
    waitingForProof: Boolean(proofGrace && state.status === 'grace'),
    planName: pkg?.name || sub.packageName || '',
    package: pkg,
    maxTables: terms.maxTables,
    version: terms.version,
    serviceOff,
    // The admin app hides paid pages once a plan ends, whatever the enforcement switch says.
    locked: state.ended && (state.status !== 'none' || settings.enforceExpiry),
    modules: list,
    features: list.filter((m) => m.available).map((m) => m.key),
    has: (key) => list.some((m) => m.key === key && m.available),
  };
}

module.exports = { DAY, billingSettings, planState, planTerms, computeModules, getAccess };
