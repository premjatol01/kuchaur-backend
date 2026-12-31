const Module = require('../models/Module');
const ModuleException = require('../models/ModuleException');
const Package = require('../models/Package');
const Restaurant = require('../models/Restaurant');
const { byKey, ensureModulesSynced } = require('../constants/modulesCatalog');
const { ensurePackagesSynced } = require('../constants/packagesCatalog');
const { getAccess } = require('../services/access');
const { logEvent } = require('../services/billing');
const { fail, handle } = require('../utils/httpError');

const who = (req) => req.user?.name || 'Super admin';

// @route   GET /api/modules
exports.getModules = handle(async (req, res) => {
  await Promise.all([ensureModulesSynced(), ensurePackagesSynced()]);
  const [modules, packages, exceptions] = await Promise.all([
    Module.find().sort({ sort: 1 }).lean(),
    Package.find({ status: 'active' }).select('name features').sort({ price: 1 }).lean(),
    ModuleException.find({ $or: [{ until: null }, { until: { $gt: new Date() } }] }).select('moduleKey').lean(),
  ]);
  res.json({
    success: true,
    data: modules.filter((m) => byKey[m.key]).map((m) => ({
      ...m,
      needs: (byKey[m.key].needs || []).map((key) => ({ key, name: modules.find((x) => x.key === key)?.name || key })),
      plans: packages.filter((p) => p.features.includes(m.key)).map((p) => p.name),
      exceptions: exceptions.filter((e) => e.moduleKey === m.key).length,
    })),
  });
});

// @route   PATCH /api/modules/:key
exports.updateModule = handle(async (req, res) => {
  const { name, description, maintenance, maintenanceNote } = req.body;
  const mod = await Module.findOne({ key: req.params.key });
  if (!mod) fail(404, 'Module not found');
  if (name !== undefined) mod.name = name;
  if (description !== undefined) mod.description = description;
  if (maintenance !== undefined) mod.maintenance = maintenance === true;
  if (maintenanceNote !== undefined) mod.maintenanceNote = maintenanceNote;
  await mod.save();
  const message = maintenance === undefined
    ? `${mod.name} updated`
    : mod.maintenance ? `${mod.name} is switched off for every restaurant` : `${mod.name} is back on`;
  res.json({ success: true, data: mod, message });
});

async function restaurantModules(id) {
  const restaurant = await Restaurant.findById(id).select('name subscription').lean();
  if (!restaurant) fail(404, 'Restaurant not found');
  const [{ package: pkg, has, ...access }, exceptions] = await Promise.all([
    getAccess(restaurant),
    ModuleException.find({ restaurantId: id }).lean(),
  ]);
  return { restaurant: { id: restaurant._id, name: restaurant.name }, ...access, exceptions };
}

// @route   GET /api/modules/restaurants/:id
exports.getRestaurantModules = handle(async (req, res) => {
  res.json({ success: true, data: await restaurantModules(req.params.id) });
});

// @route   PUT /api/modules/restaurants/:id/:key   { mode, reason, until }
exports.setException = handle(async (req, res) => {
  const { id, key } = req.params;
  if (!byKey[key]) fail(404, 'Module not found');
  if (!(await Restaurant.exists({ _id: id }))) fail(404, 'Restaurant not found');
  const { mode, reason, until } = req.body;
  if (!['allow', 'block'].includes(mode)) fail(400, 'Choose allow or block');
  if (!String(reason || '').trim()) fail(400, 'Please write a reason');
  const end = until ? new Date(`${String(until).slice(0, 10)}T23:59:59+05:30`) : null;
  if (end && (Number.isNaN(end.getTime()) || end < new Date())) fail(400, 'Choose an end date in the future');
  await ModuleException.findOneAndUpdate(
    { restaurantId: id, moduleKey: key },
    { $set: { mode, reason: reason.trim(), until: end, createdBy: who(req) } },
    { upsert: true, runValidators: true }
  );
  logEvent(id, `${byKey[key].name} ${mode === 'allow' ? 'switched on' : 'switched off'} as an exception: ${reason.trim()}`, who(req));
  const data = await restaurantModules(id);
  const affected = mode === 'block' ? data.modules.filter((m) => m.reason === 'needs').map((m) => m.name) : [];
  const own = data.modules.find((m) => m.key === key);
  const message = mode === 'allow' && !own.available
    ? `Saved, but ${own.name} is still off: ${own.message}`
    : `${own.name} is ${mode === 'allow' ? 'on' : 'off'}${affected.length ? `. This also turns off ${affected.join(', ')}` : ''}`;
  res.json({ success: true, data, message });
});

// @route   DELETE /api/modules/restaurants/:id/:key
exports.removeException = handle(async (req, res) => {
  const { id, key } = req.params;
  const gone = await ModuleException.findOneAndDelete({ restaurantId: id, moduleKey: key });
  if (!gone) fail(404, 'There is no exception for this module');
  logEvent(id, `Exception for ${byKey[key]?.name || key} removed`, who(req));
  res.json({ success: true, data: await restaurantModules(id), message: 'Back to what the plan includes' });
});
