const { getAccess } = require('../services/access');

/**
 * Lets the request through only when the restaurant's plan includes the module.
 * Pass several keys for data that more than one module reads: any one of them is enough.
 */
const requireFeature = (...keys) => async (req, res, next) => {
  try {
    if (req.user?.role === 'super_admin') return next();

    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) {
      return res.status(403).json({ success: false, code: 'RESTAURANT_REQUIRED', message: 'No associated restaurant found for this account.' });
    }
    if (!req.access) req.access = await getAccess(restaurantId);
    const access = req.access;
    if (!access) return res.status(404).json({ success: false, message: 'Restaurant not found' });

    if (keys.some((key) => access.has(key))) {
      req.restaurantFeatures = access.features;
      req.restaurantPlanName = access.planName;
      return next();
    }

    const m = access.modules.find((x) => x.key === keys[0]);
    const code = { ended: 'PLAN_ENDED', maintenance: 'MODULE_MAINTENANCE' }[m?.reason] || 'FEATURE_LOCKED';
    const message = m?.reason === 'plan'
      ? `${m.name} is not included in your ${access.planName || 'current'} plan. Upgrade to use it.`
      : `${m?.name || keys[0]}: ${m?.message || 'not available'}`;
    return res.status(code === 'MODULE_MAINTENANCE' ? 503 : 403).json({
      success: false, code, feature: keys[0], planName: access.planName, message,
    });
  } catch (err) {
    console.error('Feature guard error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/** Different modules for reading and for changing data. */
const requireFeatureFor = ({ read, write }) => {
  const canRead = requireFeature(...read);
  const canWrite = requireFeature(...write);
  return (req, res, next) => (req.method === 'GET' ? canRead : canWrite)(req, res, next);
};

module.exports = { requireFeature, requireFeatureFor };
