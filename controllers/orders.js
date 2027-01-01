const mongoose = require('mongoose');
const Order = require('../models/Order');
const Session = require('../models/Session');
const Table = require('../models/Table');
const Offer = require('../models/Offer');
const Counter = require('../models/Counter');
const Restaurant = require('../models/Restaurant');
const Customer = require('../models/Customer');
const PlatformSettings = require('../models/PlatformSettings');
const WebsiteSection = require('../models/WebsiteSection');
const { getAccess } = require('../services/access');
const { priceItems } = require('../services/orderPricing');
const { withTransaction } = require('../utils/withTransaction');
const { settle, endWithoutPayment, refund, correctPayment } = require('../services/tablePayment');
const {
  isCancelled, isCancellable, findOpenSession, openSession, addOrder, editOrder, refresh, broadcast, touchCustomer,
} = require('../services/tableSession');
const { activeQty } = require('../services/tableBill');
const { loadMember } = require('../middleware/permissionGuard');
const { emitToRestaurant, emitToTable } = require('../socket');
const { sendNotification } = require('../utils/notificationHelper');
const { cleanMobile, dinerMobile } = require('../utils/dinerToken');
const { maskMobile, publicSession, publicOrder, publicOrders } = require('../utils/publicView');
const { startOfDay, dayKey } = require('../utils/istTime');
const escapeRegex = require('../utils/escapeRegex');

/**
 * Computes surface distance in meters between two lat/lng coordinates (Haversine formula).
 */
function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Earth radius in meters
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

async function resolveRestaurantAndTable(subdomain, tableId) {
  if (!subdomain || !tableId) return { error: 'Subdomain and Table ID are required.' };

  const cleanSubdomain = decodeURIComponent(subdomain).trim().toLowerCase();
  const cleanTableId = decodeURIComponent(tableId).trim();

  let restaurant = await Restaurant.findOne({
    'website.subdomain': { $regex: new RegExp(`^${escapeRegex(cleanSubdomain)}$`, 'i') }
  }).select('-admin.password');

  if (!restaurant && mongoose.isValidObjectId(cleanSubdomain)) {
    restaurant = await Restaurant.findById(cleanSubdomain).select('-admin.password');
  }

  if (!restaurant) return { error: `Restaurant '${subdomain}' not found.` };
  if ((restaurant.status && restaurant.status !== 'active') || restaurant.settings?.isActive === false) {
    return { error: `Restaurant '${restaurant.name}' is currently inactive.` };
  }

  let table = null;
  const isPreview = ['preview', 'dummy', 'test', 'table-preview'].includes(cleanTableId.toLowerCase());
  if (isPreview) {
    const existingTable = await Table.findOne({ restaurantId: restaurant._id });
    if (existingTable) {
      table = {
        ...existingTable.toObject(),
        tableNo: 'Preview Table',
        tableName: 'Preview Table'
      };
    } else {
      table = {
        _id: new mongoose.Types.ObjectId(),
        tableNo: 'Preview Table',
        tableName: 'Preview Table',
        status: 'active',
        restaurantId: restaurant._id
      };
    }
  } else {
    table = await Table.findOne({
      restaurantId: restaurant._id,
      $or: [
        ...(mongoose.isValidObjectId(cleanTableId) ? [{ _id: cleanTableId }] : []),
        { tableNo: cleanTableId },
        { tableNo: { $regex: new RegExp(`^${escapeRegex(cleanTableId)}$`, 'i') } },
        { tableId: cleanTableId }
      ]
    });
  }

  if (!table) return { error: `Table '${cleanTableId}' not found.` };
  if (!isPreview && table.status && table.status !== 'active') {
    return { error: `Table is currently inactive.` };
  }

  return { restaurant, table, isPreview };
}

/**
 * Synchronizes session favorites and customer profile favorites (union merge)
 * Loads saved favorites from customer visits into the active session,
 * and records newly favorited dishes to the customer's permanent profile.
 */
async function syncSessionAndCustomerFavorites(session, customer) {
  if (!session || !customer) return session?.favorites || [];

  const sessionFavs = new Set((session.favorites || []).map(String));
  const customerFavs = new Set((customer.favorites || []).map(String));

  const merged = Array.from(new Set([...sessionFavs, ...customerFavs]));

  let sessionChanged = false;
  let customerChanged = false;

  const currentSessionFavs = (session.favorites || []).map(String);
  if (merged.length !== currentSessionFavs.length || !merged.every((id, idx) => currentSessionFavs[idx] === id)) {
    session.favorites = merged;
    sessionChanged = true;
  }

  const currentCustFavs = (customer.favorites || []).map(String);
  if (merged.length !== currentCustFavs.length || !merged.every((id, idx) => currentCustFavs[idx] === id)) {
    customer.favorites = merged;
    customerChanged = true;
  }

  if (sessionChanged) {
    await session.save();
  }
  if (customerChanged) {
    await customer.save();
  }

  return merged;
}


const tableLabel = (table) => table?.tableNo || table?.tableId || (table?.number ? `Table ${table.number}` : 'Table');
const tableRef = (table) => ({ _id: table._id, id: table._id, tableNo: tableLabel(table) });
const cashierName = async (req) => (await loadMember(req)).name || req.user.name || 'Staff';

/** One place that turns a thrown error into the reply the apps expect. */
function sendError(res, error, label) {
  const status = error.status || (error.name === 'ValidationError' || error.name === 'CastError' ? 400 : 500);
  if (status >= 500) console.error(`${label}:`, error);
  return res.status(status).json({
    success: false,
    message: error.message,
    ...(error.errorType ? { errorType: error.errorType, items: error.items } : {}),
    ...(error.extra || {}),
  });
}

/** Sends the maintenance reply and returns true while the platform is switched off. */
async function underMaintenance(res) {
  const settings = await PlatformSettings.findOne();
  if (!settings || !(settings.maintenanceEnabled || settings.platformStatus === 'Maintenance')) return false;
  res.status(503).json({
    success: false,
    isMaintenance: true,
    message: settings.maintenanceMessage || 'Platform is currently undergoing scheduled maintenance.',
    platformName: settings.platformName || 'KuchAur',
    logoUrl: settings.logoUrl || null
  });
  return true;
}

const hasOwner = (session) => Boolean(session?.customerMobile && (session.mobileVerified || session.orderIds?.length));

/** Another table where this verified number still has an open bill. */
async function findOtherTable(restaurantId, mobile, tableId) {
  if (!mobile) return null;
  const other = await Session.findOne({ restaurantId, tableId: { $ne: tableId }, customerMobile: mobile, status: 'active', 'orderIds.0': { $exists: true } }).lean();
  if (!other) return null;
  const table = await Table.findById(other.tableId).lean();
  return { sessionId: other._id, tableId: other.tableId, tableName: tableLabel(table), orderCount: other.orderIds.length };
}
exports.findOtherTable = findOtherTable;

/** Checks that the phone is near the restaurant. Returns the refusal to send, or null. */
async function locationRefusal(restaurant, body) {
  const geofence = restaurant.portalSettings?.operations?.geofencing;
  if (!geofence?.enabled) return null;

  const section = await WebsiteSection.findOne({ restaurantId: restaurant._id, sectionId: 'map' }).lean();
  const lat = parseFloat(section?.content?.location?.latitude);
  const lng = parseFloat(section?.content?.location?.longitude);
  if (!lat || !lng) {
    // Nothing to compare with. Orders go on, and the restaurant is told once a day.
    const first = await Counter.create({ _id: `once:geofence:${restaurant._id}:${dayKey()}`, seq: 1 }).catch(() => null);
    if (first) {
      sendNotification({
        recipientType: 'restaurant', restaurantId: restaurant._id, category: 'system',
        title: 'Order location check is not working', message: 'The location check is on, but your restaurant has no map location saved. Add it on the website map section.', actionUrl: '/website',
      }).catch((e) => console.error('Geofence notification error:', e?.message));
    }
    return null;
  }

  const customerLat = parseFloat(body.customerLatitude ?? body.latitude);
  const customerLng = parseFloat(body.customerLongitude ?? body.longitude);
  if (Number.isNaN(customerLat) || Number.isNaN(customerLng)) {
    return { errorType: 'LOCATION_REQUIRED', message: 'Please allow device location access to verify you are at the restaurant dining table.' };
  }
  const distance = calculateHaversineDistance(customerLat, customerLng, lat, lng);
  const allowed = (Number(geofence.radiusMeters) || 100) + 25; // 25m grace margin for indoor GPS drift
  if (distance <= allowed) return null;
  return { errorType: 'OUT_OF_RANGE', message: `You are outside ${restaurant.name}'s dining area (${Math.round(distance)}m away). Dine-in orders can only be placed on-site.` };
}

/** Loads the saved favourites of a verified guest into the table, and the table's into the guest. */
async function mergeFavorites(session, customer) {
  if (!session || !customer) return;
  await syncSessionAndCustomerFavorites(session, customer);
}

const readFavorites = (list) => (Array.isArray(list) ? list : []).map(String).filter((id) => mongoose.isValidObjectId(id)).slice(0, 200);

const readChoice = (choice) => {
  if (!choice || !['auto', 'manual', 'removed'].includes(choice.mode)) return null;
  const offerId = choice.mode === 'manual' && mongoose.isValidObjectId(choice.offerId) ? choice.offerId : null;
  return choice.mode === 'manual' && !offerId ? null : { mode: choice.mode, offerId };
};

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC CUSTOMER PORTAL CONTROLLERS
// ─────────────────────────────────────────────────────────────────────────────

// @route   GET /api/orders/public/session/:subdomain/:tableId
// @desc    Get active table session and placed orders for customer order portal
// @access  Public (phone numbers are masked)
exports.getPublicTableSession = async (req, res) => {
  try {
    if (await underMaintenance(res)) return undefined;

    const { subdomain, tableId } = req.params;
    const resolved = await resolveRestaurantAndTable(subdomain, tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table, isPreview } = resolved;

    const session = isPreview ? null : await findOpenSession(restaurant._id, table._id);
    const orders = session ? await Order.find({ sessionId: session._id }).sort({ createdAt: 1 }) : [];

    return res.status(200).json({
      success: true,
      data: {
        restaurant: {
          id: restaurant._id,
          name: restaurant.name,
          logo: restaurant.logo,
          subdomain: restaurant.website?.subdomain,
          currency: '₹',
          gstSettings: restaurant.gstSettings || { enabled: false, percentage: 5, chargeType: 'exclusive' },
          settings: {
            isActive: restaurant.settings?.isActive !== false,
            acceptOrders: restaurant.settings?.acceptOrders !== false
          },
          socialLinks: restaurant.socialLinks || {},
          googleReviewLink: restaurant.googleReviewLink || '',
          portalSettings: restaurant.portalSettings || {}
        },
        table: { ...tableRef(table), tableId: table._id.toString(), tableName: tableLabel(table), name: tableLabel(table) },
        session: publicSession(session),
        orders: publicOrders(orders)
      }
    });
  } catch (error) {
    return sendError(res, error, 'Error fetching public table session');
  }
};

// @route   POST /api/orders/public/place-order
// @desc    Place an order from customer order portal (QR Scan)
// @access  Public. The first order at a table needs an OTP-verified number; after that everyone at
//          the table orders on the same session.
exports.placePublicOrder = async (req, res) => {
  try {
    if (await underMaintenance(res)) return undefined;

    const { subdomain, tableId, items } = req.body;
    const resolved = await resolveRestaurantAndTable(subdomain, tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table, isPreview } = resolved;

    if (isPreview) return res.status(400).json({ success: false, errorType: 'PREVIEW', message: 'This is only a preview of the menu. Scan a table QR code to order.' });
    if (restaurant.settings?.acceptOrders === false) {
      return res.status(400).json({ success: false, message: 'This restaurant is currently not accepting new orders.' });
    }
    if (!(await getAccess(restaurant)).has('live_orders')) {
      return res.status(403).json({ success: false, code: 'ORDERS_OFF', message: 'Online ordering is not available right now. Please order with the staff.' });
    }

    let refusal;
    try {
      refusal = await locationRefusal(restaurant, req.body);
    } catch (error) {
      console.error('Geofence check failed:', error.message);
      return res.status(503).json({ success: false, errorType: 'LOCATION_CHECK_FAILED', message: 'We could not check your location. Please try again.' });
    }
    if (refusal) return res.status(403).json({ success: false, ...refusal });

    // Names and prices come from the menu, never from the phone.
    const lines = await priceItems(restaurant._id, items);
    const verified = dinerMobile(req);
    const favorites = readFavorites(req.body.favorites);
    const choice = readChoice(req.body.offerChoice);

    let order = null;
    let session = null;
    // The counter may close the table while the order is on its way; then it starts a new session.
    for (let attempt = 0; attempt < 2 && !order; attempt += 1) {
      session = await findOpenSession(restaurant._id, table._id);
      if (!hasOwner(session) && !verified) {
        return res.status(403).json({ success: false, errorType: 'MOBILE_NOT_VERIFIED', message: 'Please verify your mobile number with OTP before placing your order.' });
      }
      if (!session) {
        session = await openSession(restaurant._id, table._id, {
          customerMobile: verified, mobileVerified: true, favorites, ...(choice ? { offerMode: choice.mode, offerId: choice.offerId } : {}),
        });
      }
      if (!hasOwner(session)) {
        session = await Session.findOneAndUpdate(
          { _id: session._id, status: 'active', $or: [{ customerMobile: null }, { mobileVerified: { $ne: true }, 'orderIds.0': { $exists: false } }] },
          { $set: { customerMobile: verified, mobileVerified: true } },
          { returnDocument: 'after' }
        ) || (await Session.findById(session._id));
      }
      const mobile = cleanMobile(session.customerMobile);
      const customer = await touchCustomer({ restaurantId: restaurant._id, mobile, sessionId: session._id, verified: mobile === verified });
      if (customer && !session.customerId) {
        await Session.updateOne({ _id: session._id }, { $set: { customerId: customer._id } });
      }
      order = await addOrder({ session, items: lines, source: 'qr', customer: { mobile, name: session.customerName || customer?.name || null, customerId: customer?._id || null } });
      if (order && customer) {
        await Customer.updateOne({ _id: customer._id }, { $set: { lastOrderAt: new Date() } });
        await mergeFavorites(await Session.findById(session._id), customer).catch((e) => console.warn('Favourites not merged:', e.message));
      }
    }
    if (!order) return res.status(409).json({ success: false, errorType: 'TABLE_CLOSED', message: 'This table was just closed. Please try again.' });

    const state = await refresh(session._id);
    broadcast('order:created', { ...state, order, table: tableRef(table) });

    sendNotification({
      recipientType: 'restaurant',
      restaurantId: restaurant._id,
      category: 'order',
      title: `New Order at ${tableLabel(table)}`,
      message: `${order.items.length} item(s) ordered • Total ₹${order.total || 0}`,
      actionUrl: '/orders',
      metadata: { orderId: order._id, tableId: table._id, total: order.total },
    }).catch((err) => console.error('Order notification error:', err?.message));

    return res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      data: { order: publicOrder(order), session: publicSession(state.session), orders: publicOrders(state.orders) }
    });
  } catch (error) {
    return sendError(res, error, 'Error placing public order');
  }
};

// @route   POST /api/orders/public/session/offer
// @desc    Pick another offer for the table's bill, take it off, or go back to the best one
// @access  Public (table)
exports.chooseSessionOffer = async (req, res) => {
  try {
    const { subdomain, tableId } = req.body;
    const choice = readChoice(req.body);
    if (!choice) return res.status(400).json({ success: false, message: 'Please choose an offer.' });
    const resolved = await resolveRestaurantAndTable(subdomain, tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table, isPreview } = resolved;
    if (choice.offerId && !(await Offer.exists({ _id: choice.offerId, restaurantId: restaurant._id, status: 'active' }))) {
      return res.status(404).json({ success: false, message: 'This offer is no longer running.' });
    }

    const open = isPreview ? null : await findOpenSession(restaurant._id, table._id);
    if (!open) return res.status(200).json({ success: true, data: { session: null } });
    await Session.updateOne({ _id: open._id, status: 'active' }, { $set: { offerMode: choice.mode, offerId: choice.offerId } });
    const state = await refresh(open._id);
    broadcast('session:updated', state);
    return res.status(200).json({ success: true, data: { session: publicSession(state.session), orders: publicOrders(state.orders) } });
  } catch (error) {
    return sendError(res, error, 'Error choosing offer');
  }
};

// @route   POST /api/orders/public/change-table
// @desc    Move the guest's open bill to another table
// @access  Public. Only the verified number that owns the bill can move it.
exports.changePublicTableSession = async (req, res) => {
  try {
    const { subdomain, fromTableId, toTableId } = req.body;
    if (!subdomain || !toTableId) {
      return res.status(400).json({ success: false, message: 'Subdomain and target table are required.' });
    }
    const mobile = dinerMobile(req);
    if (!mobile) {
      return res.status(403).json({ success: false, errorType: 'MOBILE_NOT_VERIFIED', message: 'Please verify your mobile number with OTP to move your bill to another table.' });
    }

    const resolved = await resolveRestaurantAndTable(subdomain, toTableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table: toTable, isPreview } = resolved;
    if (isPreview) return res.status(400).json({ success: false, message: 'Please choose a real table.' });

    const mine = { restaurantId: restaurant._id, status: 'active', customerMobile: mobile };
    let source = null;
    if (fromTableId) {
      const from = await resolveRestaurantAndTable(subdomain, fromTableId);
      if (from.table) source = await Session.findOne({ ...mine, tableId: from.table._id });
    } else {
      source = (await Session.findOne({ ...mine, tableId: { $ne: toTable._id }, 'orderIds.0': { $exists: true } })) || (await Session.findOne(mine));
    }
    if (!source) {
      return res.status(404).json({ success: false, message: 'Only the person whose number is on the bill can move it. Please ask them or the staff.' });
    }

    const toName = tableLabel(toTable);
    const reply = (state, message) => res.status(200).json({
      success: true, message,
      data: { session: publicSession(state.session), orders: publicOrders(state.orders), table: { ...tableRef(toTable), tableName: toName } }
    });
    if (String(source.tableId) === String(toTable._id)) return reply(await refresh(source._id), `Already on Table ${toName}`);

    const fromTable = await Table.findById(source.tableId);
    const result = await withTransaction(async (tx) => {
      const target = await Session.findOne({ restaurantId: restaurant._id, tableId: toTable._id, status: 'active' }).session(tx);
      const now = new Date();
      const occupied = target && target.orderIds.length > 0;
      if (occupied && cleanMobile(target.customerMobile) !== mobile) return { occupied: true };

      const close = (id, mergedInto) => Session.findOneAndUpdate(
        { _id: id, status: 'active' },
        { $set: { status: 'completed', paymentStatus: 'not_required', closedAt: now, mergedInto, orderIds: [], subtotal: 0, discount: 0, offerDiscount: 0, staffDiscount: 0, gst: 0, roundOff: 0, total: 0, appliedOffer: null }, $inc: { orderSeq: 1 } },
        { session: tx }
      );
      if (occupied) {
        // Same guest has a bill on both tables: put everything on the target's bill.
        if (!(await close(source._id, target._id))) return { gone: true };
        await Order.updateMany({ sessionId: source._id }, { $set: { sessionId: target._id, tableId: toTable._id } }, { session: tx });
        await Session.updateOne({ _id: target._id }, { $push: { orderIds: { $each: source.orderIds } }, $inc: { orderSeq: 1 }, $set: { billRequested: false } }, { session: tx });
        return { sessionId: target._id };
      }
      if (target) await close(target._id, source._id);
      const moved = await Session.findOneAndUpdate({ _id: source._id, status: 'active' }, { $set: { tableId: toTable._id }, $inc: { orderSeq: 1 } }, { session: tx });
      if (!moved) return { gone: true };
      await Order.updateMany({ sessionId: source._id }, { $set: { tableId: toTable._id } }, { session: tx });
      return { sessionId: source._id };
    });

    if (result.occupied) {
      return res.status(400).json({ success: false, errorType: 'TABLE_OCCUPIED', message: `Table ${toName} is currently occupied by another customer. Please choose an available table or ask staff.` });
    }
    if (result.gone) return res.status(409).json({ success: false, message: 'This bill was just closed.' });

    const state = await refresh(result.sessionId);
    broadcast('session:updated', { ...state, table: tableRef(toTable) });
    if (fromTable) emitToTable(fromTable._id, 'table:shifted', { toTableId: toTable._id, toTableName: toName });

    sendNotification({
      recipientType: 'restaurant',
      restaurantId: restaurant._id,
      category: 'order',
      title: `Table Shift: ${tableLabel(fromTable)} ➔ ${toName}`,
      message: `Customer (${maskMobile(mobile)}) shifted to ${toName}. ${state.orders.length} order(s) on the bill.`,
      actionUrl: '/orders',
      metadata: { sessionId: result.sessionId, fromTableId: fromTable?._id, toTableId: toTable._id }
    }).catch((err) => console.error('Notification error:', err?.message));

    return reply(state, `Table moved to ${toName}! Your orders have been shifted.`);
  } catch (error) {
    return sendError(res, error, 'Error shifting table session');
  }
};

// @route   POST /api/orders/public/session/sync-customer
// @desc    Link the verified guest to the table, unless someone already owns the bill
// @access  Public. Needs the token from the OTP check.
exports.syncCustomerToSession = async (req, res) => {
  try {
    const mobile = dinerMobile(req);
    if (!mobile) {
      return res.status(403).json({ success: false, errorType: 'MOBILE_NOT_VERIFIED', message: 'Please verify your mobile number with OTP first.' });
    }
    const resolved = await resolveRestaurantAndTable(req.body.subdomain, req.body.tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table, isPreview } = resolved;
    const name = String(req.body.name || '').trim().slice(0, 100);

    let session = isPreview ? null : await findOpenSession(restaurant._id, table._id);
    // Verified to order or for an offer: open the table now, so every phone there can order without its own code.
    if (!session && !isPreview && req.body.openTable === true) {
      const choice = readChoice(req.body.offerChoice);
      session = await openSession(restaurant._id, table._id, {
        customerMobile: mobile, mobileVerified: true, favorites: readFavorites(req.body.favorites),
        ...(name ? { customerName: name } : {}), ...(choice ? { offerMode: choice.mode, offerId: choice.offerId } : {}),
      });
    }
    if (session && !hasOwner(session)) {
      session = await Session.findOneAndUpdate(
        { _id: session._id, status: 'active' },
        { $set: { customerMobile: mobile, mobileVerified: true, ...(name ? { customerName: name } : {}) } },
        { returnDocument: 'after' }
      ) || session;
    }
    const owns = cleanMobile(session?.customerMobile) === mobile;
    // The visit is counted with the first order.
    const customer = owns
      ? await touchCustomer({ restaurantId: restaurant._id, mobile, name, sessionId: session.orderIds?.length ? session._id : null, verified: true })
      : await Customer.findOne({ restaurantId: restaurant._id, mobile });
    if (owns) {
      if (!session.customerId) session.customerId = customer._id;
      if (!session.customerName) session.customerName = name || customer.name || null;
      await mergeFavorites(session, customer);
      await session.save();
      // Orders the staff took before the guest gave a number belong to this guest too.
      await Order.updateMany({ sessionId: session._id, 'customer.mobile': { $in: [null, ''] } }, { $set: { 'customer.mobile': mobile, 'customer.customerId': customer._id } });
      broadcast('session:updated', await refresh(session._id));
      emitToTable(table._id, 'session:favorites_updated', { sessionId: session._id, favorites: session.favorites || [] });
    }

    return res.status(200).json({
      success: true,
      message: 'Mobile number verified for this table',
      data: {
        sessionId: session?._id || null,
        session: publicSession(session),
        sessionNumber: session?.sessionNumber || null,
        ownsSession: owns,
        favorites: session?.favorites?.length ? session.favorites : customer?.favorites || [],
        otherActiveTable: isPreview ? null : await findOtherTable(restaurant._id, mobile, table._id),
        customer: customer ? { id: customer._id, name: customer.name, totalVisits: customer.totalVisits, isRepeatCustomer: customer.totalVisits > 1 } : null
      }
    });
  } catch (error) {
    return sendError(res, error, 'Error syncing customer to session');
  }
};

// @route   POST /api/orders/public/session/favorite
// @desc    Toggle favorite item for the active table session and linked customer
// @access  Public
exports.toggleSessionFavorite = async (req, res) => {
  try {
    const { subdomain, tableId, itemId } = req.body;
    if (!itemId) return res.status(400).json({ success: false, message: 'Item ID is required' });
    const id = String(itemId).trim().slice(0, 60);

    const resolved = await resolveRestaurantAndTable(subdomain, tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const session = resolved.isPreview ? null : await findOpenSession(resolved.restaurant._id, resolved.table._id);
    // Liking a dish does not open a table. The phone keeps it and sends it with the first order.
    if (!session) return res.status(200).json({ success: true, data: { sessionId: null, persisted: false } });

    const isFavorite = !(session.favorites || []).map(String).includes(id);
    const change = isFavorite ? { $addToSet: { favorites: id } } : { $pull: { favorites: id } };
    const updated = await Session.findOneAndUpdate({ _id: session._id }, change, { returnDocument: 'after' });
    const mobile = cleanMobile(session.customerMobile);
    if (mobile) await Customer.updateOne({ restaurantId: session.restaurantId, mobile }, change);

    const data = { sessionId: session._id, favorites: updated.favorites, isFavorite };
    emitToTable(session.tableId, 'session:favorites_updated', { ...data, itemId: id });
    return res.status(200).json({ success: true, data: { ...data, persisted: true } });
  } catch (error) {
    return sendError(res, error, 'Error toggling session favorite');
  }
};

// @route   POST /api/orders/public/request-waiter
// @desc    Customer calls the staff, or asks for the bill, from a table
// @access  Public
exports.requestWaiter = async (req, res) => {
  try {
    const { subdomain, tableId } = req.body;
    if (!subdomain || !tableId) {
      return res.status(400).json({ success: false, message: 'Subdomain and Table ID are required.' });
    }
    const serviceType = String(req.body.serviceType || 'General Help').trim().slice(0, 80);
    const note = String(req.body.note || '').trim().slice(0, 300);

    const resolved = await resolveRestaurantAndTable(subdomain, tableId);
    if (resolved.error) return res.status(404).json({ success: false, message: resolved.error });
    const { restaurant, table, isPreview } = resolved;
    if (isPreview) return res.status(400).json({ success: false, errorType: 'PREVIEW', message: 'This is only a preview of the menu.' });

    const wantsBill = req.body.billRequest === true || /\b(bill|pay|payment)\b/i.test(serviceType);
    const access = await getAccess(restaurant);
    // Asking for the bill is part of ordering, so it works without the waiter module.
    if (!access.has('waiter_request') && !(wantsBill && access.has('live_orders'))) {
      return res.status(403).json({ success: false, code: 'WAITER_OFF', message: 'Calling a waiter from here is not available. Please ask the staff.' });
    }

    const tableName = tableLabel(table);
    let billRequested = false;
    if (wantsBill) {
      const session = await Session.findOneAndUpdate(
        { restaurantId: restaurant._id, tableId: table._id, status: 'active', 'orderIds.0': { $exists: true } },
        { $set: { billRequested: true, billedAt: new Date() } },
        { returnDocument: 'after' }
      );
      if (session) {
        billRequested = true;
        broadcast('session:updated', { session, orders: await Order.find({ sessionId: session._id }).sort({ createdAt: 1 }) });
      }
    }

    emitToRestaurant(restaurant._id, 'waiter:requested', { tableId: table._id, tableNo: tableName, tableName, serviceType, note, billRequested, requestedAt: new Date() });

    sendNotification({
      recipientType: 'restaurant',
      restaurantId: restaurant._id,
      category: 'waiter_call',
      title: billRequested ? `${tableName} asked for the bill` : `Service Call from ${tableName}`,
      message: `${serviceType}${note ? `: "${note}"` : ''}`,
      actionUrl: billRequested ? '/pos-settlement' : '/tables',
      metadata: { tableId: table._id, serviceType },
    }).catch((err) => console.error('Waiter notification error:', err?.message));

    return res.status(200).json({
      success: true,
      message: billRequested
        ? `Your bill for ${tableName} has been asked for. Please pay at the counter.`
        : `Staff has been notified for ${tableName}. A waiter will assist you shortly!`,
      data: { billRequested }
    });
  } catch (error) {
    return sendError(res, error, 'Error requesting waiter assistance');
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// RESTAURANT ADMIN CONTROLLERS (PROTECTED)
// ─────────────────────────────────────────────────────────────────────────────

// @route   GET /api/orders
// @desc    Get all orders for restaurant admin
// @access  Protected
exports.getAdminOrders = async (req, res) => {
  try {
    const { status, sessionId, tableId, today } = req.query;
    const query = { restaurantId: req.user.restaurantId };
    if (status) query.status = String(status);
    if (sessionId && mongoose.isValidObjectId(sessionId)) query.sessionId = sessionId;
    if (tableId && mongoose.isValidObjectId(tableId)) query.tableId = tableId;
    if (today === 'true') query.createdAt = { $gte: startOfDay() };

    const orders = await Order.find(query)
      .populate('tableId', 'tableNo tableId number')
      .populate('sessionId', 'sessionNumber status paymentStatus subtotal discount gst total customerMobile')
      .sort({ createdAt: -1 });

    return res.status(200).json({ success: true, count: orders.length, data: orders });
  } catch (error) {
    return sendError(res, error, 'Error fetching admin orders');
  }
};

// @route   GET /api/orders/sessions
// @desc    Get table sessions for restaurant admin
// @access  Protected
exports.getAdminSessions = async (req, res) => {
  try {
    const { status, search } = req.query;
    // Sessions joined into another table's bill hold nothing of their own.
    const query = { restaurantId: req.user.restaurantId, mergedInto: null };
    if (status) query.status = String(status);

    const sessions = await Session.find(query)
      .populate('tableId', 'tableNo tableId number section capacity status')
      .populate('orderIds')
      .sort({ startedAt: -1 });

    const term = String(search || '').trim().toLowerCase();
    const filtered = term
      ? sessions.filter((s) => [s.tableId?.tableNo || s.tableId?.tableId, s.sessionNumber, s.billNumber].some((v) => String(v || '').toLowerCase().includes(term)))
      : sessions;

    return res.status(200).json({ success: true, count: filtered.length, data: filtered });
  } catch (error) {
    return sendError(res, error, 'Error fetching admin sessions');
  }
};

// @route   POST /api/orders/manual
// @desc    Create an order manually from restaurant admin
// @access  Protected
exports.createAdminManualOrder = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const { tableId, items, customer } = req.body;
    if (!tableId) return res.status(400).json({ success: false, message: 'Table is required.' });

    const name = String(customer?.name || '').trim();
    if (name.length > 100) return res.status(400).json({ success: false, message: 'Customer name cannot exceed 100 characters.' });
    const digits = String(customer?.mobile || '').replace(/\D/g, '');
    if (digits && !/^[6-9]\d{9}$/.test(digits)) {
      return res.status(400).json({ success: false, message: 'Customer mobile must be a valid 10-digit mobile number.' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId });
    if (!table) return res.status(404).json({ success: false, message: 'Table not found.' });
    if (table.status === 'inactive') return res.status(400).json({ success: false, message: 'This table is inactive. Activate it before adding an order.' });

    const lines = await priceItems(restaurantId, items, { staff: true });
    const subtotal = lines.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const discount = Number(req.body.discount) || 0;
    if (discount < 0 || discount > subtotal) return res.status(400).json({ success: false, message: `Discount must be between ₹0 and ₹${subtotal}.` });
    if (discount > 0) {
      const member = await loadMember(req);
      if (!member.fullAccess && !member.permissions.includes('billing_settle')) {
        return res.status(403).json({ success: false, code: 'NO_PERMISSION', message: 'Your staff role cannot give a discount.' });
      }
    }

    let order = null;
    let session = null;
    for (let attempt = 0; attempt < 2 && !order; attempt += 1) {
      session = await openSession(restaurantId, table._id, digits ? { customerMobile: digits, customerName: name || null, mobileVerified: true } : { customerName: name || null });
      if (digits && !session.customerMobile) {
        session = await Session.findOneAndUpdate(
          { _id: session._id, customerMobile: null }, { $set: { customerMobile: digits, mobileVerified: true, ...(name ? { customerName: name } : {}) } }, { returnDocument: 'after' }
        ) || (await Session.findById(session._id));
      }
      const mobile = cleanMobile(session.customerMobile);
      const record = await touchCustomer({ restaurantId, mobile, name: mobile === digits ? name : '', sessionId: session._id });
      if (record && !session.customerId) await Session.updateOne({ _id: session._id }, { $set: { customerId: record._id } });
      order = await addOrder({
        session, items: lines, source: 'manual', discount,
        customer: { mobile, customerId: record?._id || null, name: name || session.customerName || null },
      });
    }
    if (!order) return res.status(409).json({ success: false, message: 'This table was just closed. Please try again.' });

    const state = await refresh(session._id);
    broadcast('order:created', { ...state, order, table });

    sendNotification({
      recipientType: 'restaurant',
      restaurantId,
      category: 'order',
      title: `Manual Order at ${tableLabel(table)}`,
      message: `${order.items.length} item(s) ordered • Total ₹${order.total || 0}`,
      actionUrl: '/orders',
      metadata: { orderId: order._id, tableId: table._id, total: order.total },
    }).catch((err) => console.error('Order notification error:', err?.message));

    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    return sendError(res, error, 'Error creating manual order');
  }
};

const ITEM_STATUSES = ['pending', 'processing', 'served'];

// @route   PUT /api/orders/:id/status
// @desc    Update whole order status (e.g. pending -> processing -> served)
// @access  Protected
exports.updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!ITEM_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    const order = await editOrder({
      restaurantId: req.user.restaurantId, orderId: req.params.id,
      change: (doc) => doc.items.forEach((item) => { if (!isCancelled(item)) item.status = status; }),
    });
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    return sendError(res, error, 'Error updating order status');
  }
};

// @route   PUT /api/orders/:id/items/:itemId/status
// @desc    Update a single item status in an order
// @access  Protected
exports.updateItemStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!ITEM_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    const order = await editOrder({
      restaurantId: req.user.restaurantId, orderId: req.params.id,
      change: (doc) => {
        const item = doc.items.id(req.params.itemId);
        if (!item) throw Object.assign(new Error('Item not found in order'), { status: 404 });
        if (!isCancelled(item)) item.status = status;
      },
    });
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    return sendError(res, error, 'Error updating item status');
  }
};

// @route   POST /api/orders/:id/cancel
// @desc    Cancel order items or entire order
// @access  Protected
exports.cancelOrderItems = async (req, res) => {
  try {
    const { selections } = req.body;
    const reason = String(req.body.reason || 'other').trim();
    const comment = String(req.body.comment || '').trim();
    if (reason.length > 200) return res.status(400).json({ success: false, message: 'Cancellation reason cannot exceed 200 characters.' });
    if (comment.length > 500) return res.status(400).json({ success: false, message: 'Cancellation comment cannot exceed 500 characters.' });
    if (reason === 'other' && comment.length < 3) {
      return res.status(400).json({ success: false, message: 'Please enter a comment (at least 3 characters) when Other is selected.' });
    }
    const by = await cashierName(req);

    const order = await editOrder({
      restaurantId: req.user.restaurantId, orderId: req.params.id,
      change: (doc) => {
        // Without a selection, everything that is not delivered yet is cancelled.
        const targets = Array.isArray(selections) && selections.length > 0
          ? selections
          : doc.items.filter(isCancellable).map((i) => ({ itemId: i._id, quantity: activeQty(i) }));
        const items = [];
        doc.items.forEach((item) => {
          const target = targets.find((t) => String(t.itemId) === String(item._id));
          if (!target || !isCancellable(item)) return;
          const quantity = Math.min(Math.max(0, Math.floor(Number(target.quantity) || 0)), activeQty(item));
          if (!quantity) return;
          item.cancelledQty = (item.cancelledQty || 0) + quantity;
          if (item.cancelledQty >= item.quantity) item.status = 'cancelled';
          items.push({ itemId: item._id, name: item.name, variantName: item.variantName, quantity, price: item.price });
        });
        if (!items.length) throw Object.assign(new Error('These items are already delivered or cancelled.'), { status: 400 });
        const at = new Date();
        doc.cancellations.push({ itemId: items[0].itemId, items, quantity: items.reduce((sum, i) => sum + i.quantity, 0), reason, comment, at, by });
        Object.assign(doc, { cancelReason: reason, cancelComment: comment, cancelledAt: at });
      },
    });
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    return sendError(res, error, 'Error cancelling order items');
  }
};

const findOwnSession = (req) => Session.findOne({ _id: req.params.sessionId, restaurantId: req.user.restaurantId });

// @route   POST /api/orders/sessions/:sessionId/serve-all
// @desc    Mark all remaining items in session as served
// @access  Protected
exports.serveAllInSession = async (req, res) => {
  try {
    const session = await findOwnSession(req);
    if (!session) return res.status(404).json({ success: false, message: 'Session not found' });
    const orders = await Order.find({ sessionId: session._id, status: { $in: ['pending', 'processing'] } }).select('_id').lean();
    for (const { _id } of orders) {
      await editOrder({
        restaurantId: req.user.restaurantId, orderId: _id,
        change: (doc) => doc.items.forEach((item) => { if (!isCancelled(item)) item.status = 'served'; }),
      });
    }
    return res.status(200).json({ success: true, message: 'All items marked as served' });
  } catch (error) {
    return sendError(res, error, 'Error serving all items in session');
  }
};

/** Tells every screen that a table is free, and where the guest's phone should go next. */
async function announceClosed(session) {
  const doc = await Restaurant.findById(session.restaurantId).select('googleReviewLink portalSettings').lean();
  const config = doc?.portalSettings?.operations?.sessionEndRedirect || {};
  const redirectTarget = config.target || 'website';
  const redirectUrl = redirectTarget === 'google_review' ? doc?.googleReviewLink || config.googleReviewUrl || '' : '';
  const data = { session, tableId: session.tableId, redirectTarget, redirectUrl };
  emitToRestaurant(session.restaurantId, 'session:completed', data);
  emitToTable(session.tableId, 'session:completed', data);
}
exports.announceClosed = announceClosed;

// @route   POST /api/orders/sessions/:sessionId/pay
// @desc    Take the payment, issue the bill and free the table
// @access  Protected (billing_settle)
exports.markSessionPaid = async (req, res) => {
  try {
    const session = await settle({
      restaurantId: req.user.restaurantId, sessionId: req.params.sessionId, body: req.body || {}, by: await cashierName(req),
    });
    await announceClosed(session);
    return res.status(200).json({ success: true, message: 'Payment recorded and session completed successfully. Table is now free!', data: session });
  } catch (error) {
    return sendError(res, error, 'Error marking session as paid');
  }
};

// @route   POST /api/orders/sessions/:sessionId/end
// @desc    Close a table without payment (empty table, everything cancelled, or an unpaid bill with a reason)
// @access  Protected
exports.endSessionDirectly = async (req, res) => {
  try {
    const member = await loadMember(req);
    const session = await endWithoutPayment({
      restaurantId: req.user.restaurantId, sessionId: req.params.sessionId, reason: req.body?.reason,
      by: await cashierName(req), isManager: member.isManager,
    });
    await announceClosed(session);
    return res.status(200).json({ success: true, message: 'Session ended and table freed successfully', data: session });
  } catch (error) {
    return sendError(res, error, 'Error ending session directly');
  }
};

// @route   POST /api/orders/sessions/:sessionId/refund
// @desc    Give money back on a paid bill, with its own credit note number
// @access  Protected (owner or manager)
exports.refundSession = async (req, res) => {
  try {
    if (!(await loadMember(req)).isManager) {
      return res.status(403).json({ success: false, code: 'NO_PERMISSION', message: 'Only the owner or a manager can refund a bill.' });
    }
    const session = await refund({ restaurantId: req.user.restaurantId, sessionId: req.params.sessionId, body: req.body || {}, by: await cashierName(req) });
    emitToRestaurant(session.restaurantId, 'session:updated', { session });
    return res.status(200).json({ success: true, message: 'Refund recorded', data: session });
  } catch (error) {
    return sendError(res, error, 'Error refunding session');
  }
};

// @route   PUT /api/orders/sessions/:sessionId/payment-method
// @desc    Fix a payment entered under the wrong method
// @access  Protected (billing_settle)
exports.correctSessionPayment = async (req, res) => {
  try {
    const session = await correctPayment({ restaurantId: req.user.restaurantId, sessionId: req.params.sessionId, body: req.body || {}, by: await cashierName(req) });
    emitToRestaurant(session.restaurantId, 'session:updated', { session });
    return res.status(200).json({ success: true, message: 'Payment method updated', data: session });
  } catch (error) {
    return sendError(res, error, 'Error correcting payment');
  }
};

// @route   POST /api/orders/waiter/acknowledge
// @desc    Staff acknowledges or resolves a customer waiter call and notifies the customer table
// @access  Protected (Restaurant Staff / Admin)
exports.acknowledgeWaiter = async (req, res) => {
  try {
    const { tableId, staffName } = req.body;
    if (!tableId) {
      return res.status(400).json({ success: false, message: 'Table ID is required' });
    }

    if (!mongoose.isValidObjectId(tableId) || !(await Table.exists({ _id: tableId, restaurantId: req.user.restaurantId }))) {
      return res.status(404).json({ success: false, message: 'Table not found' });
    }

    const responder = staffName || req.user?.name || 'A team member';

    // Notify customer table room via real-time WebSocket
    emitToTable(tableId, 'waiter:acknowledged', {
      tableId,
      staffName: responder,
      message: `${responder} is on the way to assist your table!`,
      acknowledgedAt: new Date(),
    });

    return res.status(200).json({
      success: true,
      message: 'Waiter call acknowledged successfully',
    });
  } catch (error) {
    console.error('Error acknowledging waiter call:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @route   POST /api/orders/sessions/:sessionId/bill
// @desc    Mark bill as requested / generated for a table session (moves table to Billed state)
// @access  Protected
exports.requestBillSession = async (req, res) => {
  try {
    const session = await Session.findOneAndUpdate(
      { _id: req.params.sessionId, restaurantId: req.user.restaurantId, status: 'active' },
      { $set: { billRequested: true, billedAt: new Date() } },
      { returnDocument: 'after' }
    );
    if (!session) {
      const exists = await findOwnSession(req);
      return res.status(exists ? 400 : 404).json({ success: false, message: exists ? 'Session is already completed' : 'Session not found' });
    }
    broadcast('session:updated', { session, orders: await Order.find({ sessionId: session._id }).sort({ createdAt: 1 }) });
    return res.status(200).json({ success: true, message: 'Bill requested successfully', data: session });
  } catch (error) {
    return sendError(res, error, 'Error requesting bill for session');
  }
};
