const Package = require('../models/Package');
const PackageVersion = require('../models/PackageVersion');
const Restaurant = require('../models/Restaurant');
const Subscription = require('../models/Subscription');
const Invoice = require('../models/Invoice');
const { BILLING_DURATIONS, TRIAL_DURATION, ensurePackagesSynced } = require('../constants/packagesCatalog');
const { MODULE_KEYS, missingNeeds } = require('../constants/modulesCatalog');
const { freezeTerms, snapshotVersion, isTrialPackage } = require('../services/billing');
const { fail, handle } = require('../utils/httpError');

const who = (req) => req.user?.name || 'Super admin';
const isSuperAdmin = (req) => req.user?.role === 'super_admin';

/** Visitors see plans on sale. The super admin sees everything, with customer counts. */
async function listPackages(req) {
  await ensurePackagesSynced();
  if (!isSuperAdmin(req)) {
    return Package.find({ status: 'active', restaurantId: null }).sort({ price: 1, createdAt: 1 }).lean();
  }
  const query = req.query.status ? { status: String(req.query.status) } : {};
  const [packages, counts] = await Promise.all([
    Package.find(query).populate('restaurantId', 'name').sort({ price: 1, createdAt: 1 }).lean(),
    Restaurant.aggregate([
      { $match: { 'subscription.packageId': { $ne: null }, 'subscription.status': { $ne: 'cancelled' } } },
      { $group: { _id: '$subscription.packageId', n: { $sum: 1 } } },
    ]),
  ]);
  const byId = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
  return packages.map(({ restaurantId, ...p }) => ({
    ...p,
    restaurantId: restaurantId?._id || null,
    restaurantName: restaurantId?.name || '',
    customers: byId[String(p._id)] || 0,
  }));
}

// @route   GET /api/packages/catalog
exports.getPackageCatalog = handle(async (req, res) => {
  const packages = await listPackages(req);
  res.json({ success: true, data: { packages, durations: BILLING_DURATIONS, trialDuration: TRIAL_DURATION } });
});

// @route   GET /api/packages
exports.getPackages = handle(async (req, res) => {
  res.json({ success: true, data: await listPackages(req), durations: BILLING_DURATIONS, trialDuration: TRIAL_DURATION });
});

// @route   GET /api/packages/:id
exports.getPackage = handle(async (req, res) => {
  await ensurePackagesSynced();
  const pkg = await Package.findById(req.params.id);
  if (!pkg || (!isSuperAdmin(req) && (pkg.status !== 'active' || pkg.restaurantId))) fail(404, 'Package not found');
  res.json({ success: true, data: pkg });
});

function cleanPricing(pricing, isTrial) {
  if (!Array.isArray(pricing) || !pricing.length) fail(400, 'Add at least one price');
  const known = isTrial ? [TRIAL_DURATION] : BILLING_DURATIONS;
  const rows = pricing.map((row) => {
    const days = Number(row.durationDays);
    const price = Number(row.price);
    const match = known.find((d) => d.durationDays === days);
    if (!match) fail(400, `Choose one of these durations: ${known.map((d) => d.label).join(', ')}`);
    if (row.price === '' || row.price === null || !Number.isFinite(price) || price < 0) fail(400, `Enter a price for ${match.label}`);
    if (isTrial && price !== 0) fail(400, 'A free trial must cost ₹0');
    if (!isTrial && price <= 0) fail(400, `The price for ${match.label} must be more than ₹0`);
    return { duration: match.key, durationDays: match.durationDays, durationDisplay: match.label, price, isPopular: Boolean(row.isPopular) };
  });
  if (new Set(rows.map((r) => r.durationDays)).size !== rows.length) fail(400, 'Each duration can have only one price');
  return rows.sort((a, b) => a.durationDays - b.durationDays);
}

function cleanFeatures(features) {
  const keys = MODULE_KEYS.filter((k) => (features || []).includes(k));
  if (!keys.length) fail(400, 'Choose at least one module');
  const missing = missingNeeds(keys);
  if (missing.length) fail(400, missing.join('. '), 'MODULE_NEEDS');
  return keys;
}

async function checkName(name, exceptId) {
  const clean = String(name || '').trim();
  if (!clean) fail(400, 'Package name is required');
  const taken = await Package.findOne({ name: clean, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).collation({ locale: 'en', strength: 2 }).select('_id');
  if (taken) fail(409, `A package named ${clean} already exists`);
  return clean;
}

// @route   POST /api/packages
exports.createPackage = handle(async (req, res) => {
  const { name, description, maxTables, features, pricing, isTrial, restaurantId, publish } = req.body;
  if (isTrial && (await Package.exists({ isTrial: true, status: 'active' })) && publish) fail(409, 'Retire the current free trial first. Only one can be on sale.');
  if (restaurantId && !(await Restaurant.exists({ _id: restaurantId }))) fail(404, 'Restaurant not found');
  const rows = cleanPricing(pricing, Boolean(isTrial));
  const pkg = await Package.create({
    name: await checkName(name),
    description,
    maxTables,
    features: cleanFeatures(features),
    pricing: rows,
    price: rows[0].price,
    isTrial: Boolean(isTrial),
    restaurantId: restaurantId || null,
    status: publish ? 'active' : 'draft',
  });
  await snapshotVersion(pkg, who(req));
  res.status(201).json({ success: true, data: pkg, message: publish ? `${pkg.name} is on sale` : `${pkg.name} saved as a draft` });
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const priceShape = (rows) => (rows || []).map((r) => [r.durationDays, Number(r.price)]).sort((a, b) => a[0] - b[0]);

// @route   PUT /api/packages/:id
// Customers keep the modules and table limit they bought unless `applyToCurrent` is sent.
exports.updatePackage = handle(async (req, res) => {
  const pkg = await Package.findById(req.params.id);
  if (!pkg) fail(404, 'Package not found');
  const { name, description, maxTables, features, pricing, status, applyToCurrent } = req.body;
  const trial = isTrialPackage(pkg);

  const next = {
    features: Array.isArray(features) ? cleanFeatures(features) : [...pkg.features],
    maxTables: maxTables !== undefined ? Number(maxTables) : pkg.maxTables,
    pricing: Array.isArray(pricing) && pricing.length ? cleanPricing(pricing, trial) : pkg.pricing.map((p) => p.toObject()),
  };
  const termsChanged = !same([...next.features].sort(), [...pkg.features].sort()) || next.maxTables !== pkg.maxTables;
  const priceChanged = !same(priceShape(next.pricing), priceShape(pkg.pricing));
  const customers = await Restaurant.countDocuments({ 'subscription.packageId': pkg._id });
  const newVersion = (termsChanged || priceChanged) && customers > 0;

  if (name !== undefined) pkg.name = await checkName(name, pkg._id);
  if (description !== undefined) pkg.description = description;
  pkg.maxTables = next.maxTables;
  // Validate before touching customers, so a bad value cannot leave them half changed.
  await pkg.validate();
  if (newVersion) {
    const before = await Package.findById(pkg._id).lean();
    await freezeTerms(before);
    await snapshotVersion(before);
    pkg.version = (pkg.version || 1) + 1;
  }
  pkg.features = next.features;
  pkg.pricing = next.pricing;
  pkg.price = Number(next.pricing[0].price);
  if (status === 'active' || status === 'inactive') pkg.status = status;
  await pkg.save();
  if (newVersion) await snapshotVersion(pkg, who(req));
  else await PackageVersion.updateOne(
    { packageId: pkg._id, version: pkg.version || 1 },
    { $set: { name: pkg.name, description: pkg.description, maxTables: pkg.maxTables, features: pkg.features, pricing: pkg.pricing, changedBy: who(req) } },
    { upsert: true }
  );
  if (applyToCurrent && customers) {
    await Restaurant.updateMany(
      { 'subscription.packageId': pkg._id },
      { $set: { 'subscription.terms': { version: pkg.version, features: pkg.features, maxTables: pkg.maxTables } } }
    );
    await Subscription.updateMany(
      { packageId: pkg._id, status: 'active' },
      { $set: { features: pkg.features, maxTables: pkg.maxTables, version: pkg.version } }
    );
  }
  const message = !newVersion
    ? 'Package updated successfully'
    : applyToCurrent
      ? `Version ${pkg.version} saved and given to ${customers} current ${customers === 1 ? 'customer' : 'customers'}`
      : `Version ${pkg.version} saved. ${customers} current ${customers === 1 ? 'customer keeps' : 'customers keep'} what they bought until they renew.`;
  res.json({ success: true, data: pkg, message });
});

// @route   PATCH /api/packages/:id/status
exports.togglePackageStatus = handle(async (req, res) => {
  const pkg = await Package.findById(req.params.id);
  if (!pkg) fail(404, 'Package not found');
  const next = pkg.status === 'active' ? 'inactive' : 'active';
  if (next === 'active') {
    cleanFeatures(pkg.features);
    if (isTrialPackage(pkg) && (await Package.exists({ _id: { $ne: pkg._id }, isTrial: true, status: 'active' }))) {
      fail(409, 'Another free trial is on sale. Retire it first.');
    }
  }
  pkg.status = next;
  await pkg.save();
  res.json({ success: true, data: pkg, message: next === 'active' ? `${pkg.name} is on sale` : `${pkg.name} is retired. Current customers keep it.` });
});

// @route   DELETE /api/packages/:id
exports.deletePackage = handle(async (req, res) => {
  const pkg = await Package.findById(req.params.id);
  if (!pkg) fail(404, 'Package not found');
  if (pkg.status !== 'draft') fail(409, 'Only a draft can be deleted. Retire this package instead.');
  const used = await Promise.all([
    Restaurant.exists({ 'subscription.packageId': pkg._id }),
    Subscription.exists({ packageId: pkg._id }),
    Invoice.exists({ 'order.packageId': pkg._id }),
  ]);
  if (used.some(Boolean)) fail(409, 'This package has customers or invoices, so it cannot be deleted');
  await PackageVersion.deleteMany({ packageId: pkg._id });
  await pkg.deleteOne();
  res.json({ success: true, message: `${pkg.name} deleted` });
});

// @route   GET /api/packages/:id/versions
exports.getPackageVersions = handle(async (req, res) => {
  const [versions, counts] = await Promise.all([
    PackageVersion.find({ packageId: req.params.id }).sort({ version: -1 }).lean(),
    Restaurant.find({ 'subscription.packageId': req.params.id }).select('subscription.terms.version').lean(),
  ]);
  const pkg = await Package.findById(req.params.id).select('version').lean();
  if (!pkg) fail(404, 'Package not found');
  const on = {};
  counts.forEach((r) => {
    const v = r.subscription?.terms?.version || pkg.version || 1;
    on[v] = (on[v] || 0) + 1;
  });
  res.json({ success: true, data: versions.map((v) => ({ ...v, customers: on[v.version] || 0, current: v.version === (pkg.version || 1) })) });
});
