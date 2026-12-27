const Package = require('../models/Package');
const {
  BILLING_DURATIONS,
  TRIAL_DURATION,
  ensurePackagesSynced,
} = require('../constants/packagesCatalog');

// @desc    Get shared subscription packages catalog and supported billing durations
// @route   GET /api/packages/catalog
// @access  Public
exports.getPackageCatalog = async (req, res) => {
  try {
    await ensurePackagesSynced();

    const { status } = req.query;
    const query = {};
    if (status) query.status = status;

    const packages = await Package.find(query).sort({ price: 1, createdAt: 1 });
    res.status(200).json({
      success: true,
      data: {
        packages,
        durations: BILLING_DURATIONS,
        trialDuration: TRIAL_DURATION,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all packages
// @route   GET /api/packages
// @access  Public
exports.getPackages = async (req, res) => {
  try {
    await ensurePackagesSynced();

    const { status } = req.query;
    const query = {};
    if (status) query.status = status;

    const packages = await Package.find(query).sort({ price: 1, createdAt: 1 });
    res.status(200).json({
      success: true,
      data: packages,
      durations: BILLING_DURATIONS,
      trialDuration: TRIAL_DURATION,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get single package by ID
// @route   GET /api/packages/:id
// @access  Public
exports.getPackage = async (req, res) => {
  try {
    await ensurePackagesSynced();
    const pkg = await Package.findById(req.params.id);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found' });
    }
    res.status(200).json({ success: true, data: pkg });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update package details, pricing tiers, or features
// @route   PUT /api/packages/:id
// @access  Private (Super Admin)
exports.updatePackage = async (req, res) => {
  try {
    const pkg = await Package.findById(req.params.id);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found' });
    }

    const { description, maxTables, features, pricing, status } = req.body;
    if (description !== undefined) pkg.description = description;
    if (maxTables !== undefined) pkg.maxTables = Number(maxTables);
    if (Array.isArray(features)) pkg.features = features.filter((f) => f !== 'biz_growth');
    if (Array.isArray(pricing) && pricing.length > 0) {
      pkg.pricing = pricing;
      pkg.price = Number(pricing[0].price ?? pkg.price);
    }
    if (status === 'active' || status === 'inactive') pkg.status = status;

    await pkg.save();
    res.status(200).json({ success: true, data: pkg, message: 'Package updated successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Toggle package status
// @route   PATCH /api/packages/:id/status
// @access  Private (Super Admin)
exports.togglePackageStatus = async (req, res) => {
  try {
    const pkg = await Package.findById(req.params.id);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found' });
    }
    pkg.status = pkg.status === 'active' ? 'inactive' : 'active';
    await pkg.save();
    res.status(200).json({ success: true, data: pkg, message: `Package ${pkg.status}` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
