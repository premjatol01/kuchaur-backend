const Staff = require('../models/Staff');
const User = require('../models/User');
const Restaurant = require('../models/Restaurant');

/**
 * Who is signed in, seen from the restaurant: the owner, or a staff member with set permissions.
 * A login whose staff record was removed or paused gets nothing, instead of counting as the owner.
 */
async function resolveMember(user) {
  const email = String(user.email || '').toLowerCase();
  const staff = await Staff.findOne({ email, restaurantId: user.restaurantId }).lean();
  if (staff) {
    const active = staff.status === 'active' || Boolean(staff.isOwner);
    const fullAccess = active && (staff.isOwner || staff.roleId === 'admin');
    return {
      name: staff.name || user.name, roleId: staff.roleId, active, fullAccess,
      isManager: active && (fullAccess || staff.roleId === 'manager'),
      permissions: active ? staff.permissions || [] : [],
    };
  }
  const restaurant = await Restaurant.findById(user.restaurantId).select('admin.email').lean();
  let isOwner = String(restaurant?.admin?.email || '').toLowerCase() === email;
  if (!isOwner) {
    // The owner may have changed their login email; the first login made for a restaurant is theirs.
    const first = await User.findOne({ restaurantId: user.restaurantId, role: 'restaurant_admin' }).sort({ createdAt: 1 }).select('_id').lean();
    isOwner = String(first?._id) === String(user._id);
  }
  return { name: user.name, roleId: isOwner ? 'admin' : 'none', active: isOwner, fullAccess: isOwner, isManager: isOwner, permissions: [] };
}

const loadMember = async (req) => {
  if (!req.member) {
    req.member = req.user.role === 'super_admin'
      ? { name: req.user.name, roleId: 'super_admin', active: true, fullAccess: true, isManager: true, permissions: [] }
      : await resolveMember(req.user);
  }
  return req.member;
};

/** Use after `protect`. Any one of the listed staff permissions is enough. */
const requirePermission = (...keys) => async (req, res, next) => {
  try {
    const member = await loadMember(req);
    if (member.fullAccess || keys.some((key) => member.permissions.includes(key))) return next();
    return res.status(403).json({ success: false, code: 'NO_PERMISSION', message: 'Your staff role does not allow this. Please ask the owner or a manager.' });
  } catch (error) {
    console.error('Permission guard error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { requirePermission, loadMember };
