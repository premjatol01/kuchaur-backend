const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const Offer = require('../models/Offer');
const { evaluateAll, runningOffers } = require('../services/offerEngine');
const { priceItems } = require('../services/orderPricing');
const { findOpenSession, liveItems, priceTable } = require('../services/tableSession');
const Order = require('../models/Order');
const Table = require('../models/Table');
const { cleanMobile, dinerMobile } = require('../utils/dinerToken');
const { dayKey } = require('../utils/istTime');
const escapeRegex = require('../utils/escapeRegex');
const Restaurant = require('../models/Restaurant');

const saveOfferBase64Image = (dataUrl, restaurantId) => {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  const matches = dataUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
  if (!matches || matches.length < 3) return dataUrl;
  let ext = matches[1].toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  if (ext === 'svg+xml') ext = 'svg';
  const buffer = Buffer.from(matches[2], 'base64');
  const uploadDir = path.join(__dirname, '../public/uploads/offers');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  const filename = `${restaurantId || 'offer'}-${Date.now()}-${Math.round(Math.random() * 1e9)}.${ext}`;
  fs.writeFileSync(path.join(uploadDir, filename), buffer);
  return `/uploads/offers/${filename}`;
};

/** The Indian calendar day of a date from the offer form, as YYYY-MM-DD. */
const toDay = (value) => {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : dayKey(date);
};

/** What each kind of offer cannot work without. Used when creating and when editing. */
function offerProblem(o) {
  if (o.type === 'repeat_order') {
    if (!(o.previousOrderAmount > 0)) return 'Previous order amount must be greater than 0';
    if (!(o.repeatWithinDays > 0)) return 'Repeat within days must be greater than 0';
  }
  if (o.type === 'order_value' && !(o.minimumOrderAmount > 0)) return 'Minimum order amount must be greater than 0';
  if (o.type === 'low_traffic') {
    if (!['order_value', 'menu_item'].includes(o.promotionMode)) return 'Promotion mode must be order_value or menu_item';
    if (!['day_of_week', 'specific_date'].includes(o.dayType)) return 'Day type must be day_of_week or specific_date';
    if (o.dayType === 'day_of_week' && !o.dayOfWeek) return 'Please select a day of the week';
    if (o.dayType === 'specific_date' && !o.specificDate) return 'Please select a specific date';
    if (o.promotionMode === 'order_value' && !(o.minimumOrderAmount > 0)) return 'Minimum order amount must be greater than 0';
    if (o.promotionMode === 'menu_item' && !o.menuItemId) return 'Please select a menu item';
  }
  return null;
}

// Helper to resolve Restaurant ID from either ObjectId or subdomain
async function resolveRestaurant(identifier) {
  if (!identifier) return null;
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    const restaurant = await Restaurant.findById(identifier);
    if (restaurant) return restaurant;
  }
  const cleanSubdomain = String(identifier).trim().toLowerCase();
  return await Restaurant.findOne({
    'website.subdomain': { $regex: new RegExp(`^${escapeRegex(cleanSubdomain)}$`, 'i') }
  });
}

// ==========================================
// RESTAURANT ADMIN ENDPOINTS (Protected)
// ==========================================

/**
 * GET /api/offers
 * List all offers for the logged-in restaurant
 */
exports.getOffers = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ success: false, message: 'No restaurant associated with this user' });
    }

    const { search, type, status } = req.query;
    const query = { restaurantId };

    if (['repeat_order', 'order_value', 'low_traffic'].includes(type)) {
      query.type = type;
    }
    if (status === 'active' || status === 'inactive') {
      query.status = status;
    }
    if (typeof search === 'string' && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.name = new RegExp(escaped, 'i');
    }

    const [offers, totalCount, activeCount, inactiveCount] = await Promise.all([
      Offer.find(query).sort({ createdAt: -1 }),
      Offer.countDocuments({ restaurantId }),
      Offer.countDocuments({ restaurantId, status: 'active' }),
      Offer.countDocuments({ restaurantId, status: 'inactive' }),
    ]);

    res.status(200).json({
      success: true,
      count: offers.length,
      data: offers,
      stats: { total: totalCount, active: activeCount, inactive: inactiveCount },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error fetching offers' });
  }
};

/**
 * GET /api/offers/:id
 * Get details of a single offer
 */
exports.getOfferById = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const offer = await Offer.findOne({ _id: req.params.id, restaurantId });

    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found' });
    }

    res.status(200).json({ success: true, data: offer });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error fetching offer' });
  }
};

/**
 * POST /api/offers
 * Create a new offer
 */
exports.createOffer = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ success: false, message: 'No restaurant associated with this user' });
    }

    const {
      name,
      type,
      benefit,
      validity,
      terms,
      image,
      status,
      previousOrderAmount,
      repeatWithinDays,
      minimumOrderAmount,
      promotionMode,
      dayType,
      dayOfWeek,
      specificDate,
      menuItemId,
      menuItemName
    } = req.body;

    // Basic Validation
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Offer name is required' });
    }

    if (!['repeat_order', 'order_value', 'low_traffic'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid offer type' });
    }

    if (!benefit || benefit.value === undefined || benefit.value === null || benefit.value <= 0) {
      return res.status(400).json({ success: false, message: 'A valid discount value is required' });
    }

    const benefitType = benefit.type || 'percentage';
    if (!['percentage', 'flat'].includes(benefitType)) {
      return res.status(400).json({ success: false, message: 'Benefit type must be either percentage or flat' });
    }

    if (benefitType === 'percentage' && (benefit.value < 1 || benefit.value > 100)) {
      return res.status(400).json({ success: false, message: 'Percentage discount must be between 1 and 100' });
    }

    if (!validity || !validity.startDate || !validity.endDate) {
      return res.status(400).json({ success: false, message: 'Both start date and end date are required' });
    }

    if (new Date(validity.endDate) < new Date(validity.startDate)) {
      return res.status(400).json({ success: false, message: 'End date cannot be earlier than start date' });
    }

    // Type-specific validation
    if (type === 'repeat_order') {
      if (!previousOrderAmount || previousOrderAmount <= 0) {
        return res.status(400).json({ success: false, message: 'Previous order amount must be greater than 0' });
      }
      if (!repeatWithinDays || repeatWithinDays <= 0) {
        return res.status(400).json({ success: false, message: 'Repeat within days must be greater than 0' });
      }
    } else if (type === 'order_value') {
      if (!minimumOrderAmount || minimumOrderAmount <= 0) {
        return res.status(400).json({ success: false, message: 'Minimum order amount must be greater than 0' });
      }
    } else if (type === 'low_traffic') {
      if (!['order_value', 'menu_item'].includes(promotionMode)) {
        return res.status(400).json({ success: false, message: 'Promotion mode must be order_value or menu_item' });
      }
      if (!['day_of_week', 'specific_date'].includes(dayType)) {
        return res.status(400).json({ success: false, message: 'Day type must be day_of_week or specific_date' });
      }
      if (dayType === 'day_of_week' && !dayOfWeek) {
        return res.status(400).json({ success: false, message: 'Please select a day of the week' });
      }
      if (dayType === 'specific_date' && !specificDate) {
        return res.status(400).json({ success: false, message: 'Please select a specific date' });
      }
      if (promotionMode === 'order_value' && (!minimumOrderAmount || minimumOrderAmount <= 0)) {
        return res.status(400).json({ success: false, message: 'Minimum order amount must be greater than 0' });
      }
      if (promotionMode === 'menu_item' && !menuItemId) {
        return res.status(400).json({ success: false, message: 'Please select a menu item' });
      }
    }

    const offerData = {
      restaurantId,
      name: name.trim(),
      type,
      benefit: {
        type: benefitType,
        value: Number(benefit.value)
      },
      validity: {
        startDate: new Date(validity.startDate),
        endDate: new Date(validity.endDate)
      },
      terms: terms || '',
      image: image ? saveOfferBase64Image(image, restaurantId) : '',
      status: status || 'active',
      previousOrderAmount: type === 'repeat_order' ? Number(previousOrderAmount) : undefined,
      repeatWithinDays: type === 'repeat_order' ? Number(repeatWithinDays) : undefined,
      minimumOrderAmount: (type === 'order_value' || (type === 'low_traffic' && promotionMode === 'order_value'))
        ? Number(minimumOrderAmount)
        : undefined,
      promotionMode: type === 'low_traffic' ? promotionMode : undefined,
      dayType: type === 'low_traffic' ? dayType : undefined,
      dayOfWeek: type === 'low_traffic' && dayType === 'day_of_week' ? dayOfWeek : undefined,
      specificDate: type === 'low_traffic' && dayType === 'specific_date' ? toDay(specificDate) : undefined,
      menuItemId: type === 'low_traffic' && promotionMode === 'menu_item' && mongoose.Types.ObjectId.isValid(menuItemId)
        ? menuItemId
        : undefined,
      menuItemName: type === 'low_traffic' && promotionMode === 'menu_item' ? menuItemName : undefined,
      performance: { timesAvailed: 0, totalDiscountGiven: 0 }
    };

    const newOffer = await Offer.create(offerData);
    res.status(201).json({ success: true, data: newOffer });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error creating offer' });
  }
};

/**
 * PUT /api/offers/:id
 * Update an existing offer
 */
exports.updateOffer = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const offer = await Offer.findOne({ _id: req.params.id, restaurantId });

    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found' });
    }

    const {
      name,
      type,
      benefit,
      validity,
      terms,
      image,
      status,
      previousOrderAmount,
      repeatWithinDays,
      minimumOrderAmount,
      promotionMode,
      dayType,
      dayOfWeek,
      specificDate,
      menuItemId,
      menuItemName
    } = req.body;

    // Validate if fields are provided
    if (name !== undefined) {
      if (!name.trim()) return res.status(400).json({ success: false, message: 'Offer name cannot be empty' });
      offer.name = name.trim();
    }

    if (type !== undefined) {
      if (!['repeat_order', 'order_value', 'low_traffic'].includes(type)) {
        return res.status(400).json({ success: false, message: 'Invalid offer type' });
      }
      offer.type = type;
    }

    if (benefit !== undefined) {
      const benefitType = benefit.type || offer.benefit?.type || 'percentage';
      if (!['percentage', 'flat'].includes(benefitType)) {
        return res.status(400).json({ success: false, message: 'Benefit type must be percentage or flat' });
      }
      if (benefit.value === undefined || benefit.value === null || benefit.value <= 0) {
        return res.status(400).json({ success: false, message: 'A valid discount value is required' });
      }
      if (benefitType === 'percentage' && (benefit.value < 1 || benefit.value > 100)) {
        return res.status(400).json({ success: false, message: 'Percentage discount must be between 1 and 100' });
      }
      offer.benefit = {
        type: benefitType,
        value: Number(benefit.value)
      };
    }

    if (validity !== undefined) {
      if (!validity.startDate || !validity.endDate) {
        return res.status(400).json({ success: false, message: 'Both start date and end date are required' });
      }
      if (new Date(validity.endDate) < new Date(validity.startDate)) {
        return res.status(400).json({ success: false, message: 'End date cannot be earlier than start date' });
      }
      offer.validity = {
        startDate: new Date(validity.startDate),
        endDate: new Date(validity.endDate)
      };
    }

    if (terms !== undefined) offer.terms = terms;
    if (image !== undefined) offer.image = image ? saveOfferBase64Image(image, restaurantId) : '';
    if (status !== undefined) offer.status = status;

    // Specific fields based on type
    const effectiveType = offer.type;
    if (effectiveType === 'repeat_order') {
      if (previousOrderAmount !== undefined) offer.previousOrderAmount = Number(previousOrderAmount);
      if (repeatWithinDays !== undefined) offer.repeatWithinDays = Number(repeatWithinDays);
    } else if (effectiveType === 'order_value') {
      if (minimumOrderAmount !== undefined) offer.minimumOrderAmount = Number(minimumOrderAmount);
    } else if (effectiveType === 'low_traffic') {
      if (promotionMode !== undefined) offer.promotionMode = promotionMode;
      if (dayType !== undefined) offer.dayType = dayType;
      if (dayOfWeek !== undefined) offer.dayOfWeek = dayOfWeek;
      if (specificDate !== undefined) offer.specificDate = toDay(specificDate);
      if (minimumOrderAmount !== undefined) offer.minimumOrderAmount = Number(minimumOrderAmount);
      if (menuItemId !== undefined) {
        offer.menuItemId = mongoose.Types.ObjectId.isValid(menuItemId) ? menuItemId : undefined;
      }
      if (menuItemName !== undefined) offer.menuItemName = menuItemName;
    }

    const problem = offerProblem(offer);
    if (problem) return res.status(400).json({ success: false, message: problem });

    const updated = await offer.save();
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error updating offer' });
  }
};

/**
 * PATCH /api/offers/:id/status
 * Toggle or set offer status (active/inactive)
 */
exports.toggleOfferStatus = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const offer = await Offer.findOne({ _id: req.params.id, restaurantId });

    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found' });
    }

    const nextStatus = req.body.status
      ? req.body.status
      : (offer.status === 'active' ? 'inactive' : 'active');

    if (!['active', 'inactive'].includes(nextStatus)) {
      return res.status(400).json({ success: false, message: 'Status must be active or inactive' });
    }

    offer.status = nextStatus;
    await offer.save();

    res.status(200).json({ success: true, data: offer });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error toggling offer status' });
  }
};

/**
 * DELETE /api/offers/:id
 * Delete an offer
 */
exports.deleteOffer = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const offer = await Offer.findOneAndDelete({ _id: req.params.id, restaurantId });

    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found' });
    }

    res.status(200).json({ success: true, message: 'Offer deleted successfully', data: {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error deleting offer' });
  }
};

// ==========================================
// PUBLIC CUSTOMER ENDPOINTS (QR Menu)
// ==========================================

/**
 * GET /api/public/offers/:restaurantId
 * Returns currently active, date-valid offers for customer view
 */
exports.getPublicOffers = async (req, res) => {
  try {
    const restaurant = await resolveRestaurant(req.params.restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const validOffers = await runningOffers(restaurant);

    res.status(200).json({ success: true, count: validOffers.length, data: validOffers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error fetching public offers' });
  }
};

/** Cart lines with menu prices. Lines that cannot be ordered are left out of the preview. */
async function previewLines(restaurantId, items) {
  const lines = await Promise.all(
    (Array.isArray(items) ? items : []).slice(0, 100).map(({ price, ...item }) => priceItems(restaurantId, [item]).catch(() => []))
  );
  return lines.flat();
}

/**
 * POST /api/public/offers/check-eligibility
 * Checks every running offer against the whole table: what is already ordered plus this cart.
 * Body: { restaurantId, tableId, items, offerChoice: { mode, offerId } }
 * The mobile number comes from the table's bill or the OTP token, never from the body.
 */
exports.checkOfferEligibility = async (req, res) => {
  try {
    const { restaurantId, tableId, items, offerChoice } = req.body;
    if (!restaurantId) return res.status(400).json({ success: false, message: 'restaurantId is required' });
    const restaurant = await resolveRestaurant(restaurantId);
    if (!restaurant) return res.status(404).json({ success: false, message: 'Restaurant not found' });

    const table = tableId && mongoose.isValidObjectId(tableId) ? await Table.findOne({ _id: tableId, restaurantId: restaurant._id }).select('_id').lean() : null;
    const session = table ? await findOpenSession(restaurant._id, table._id) : null;
    const [orders, cart] = await Promise.all([
      session ? Order.find({ sessionId: session._id }) : [],
      previewLines(restaurant._id, items),
    ]);

    const mobile = cleanMobile(session?.customerMobile) || dinerMobile(req);
    // Before the first order the choice lives on the phone; after that it is saved on the table.
    const choice = !session && ['auto', 'manual', 'removed'].includes(offerChoice?.mode) ? { mode: offerChoice.mode, offerId: offerChoice.offerId } : null;
    const [{ rows, best }, tablePrice] = await Promise.all([
      evaluateAll({ restaurant, session, mobile, items: [...liveItems(orders), ...cart] }),
      priceTable({ restaurant, session, orders, extraItems: cart, mobile, choice }),
    ]);

    const data = rows.map(({ offer, isEligible, eligibilityText, discount }) => ({
      ...offer, isEligible, eligibilityText, potentialDiscount: discount,
      isBestOffer: Boolean(best && String(best.offer._id) === String(offer._id)),
    }));
    res.status(200).json({
      success: true, count: data.length, data,
      preview: { ...tablePrice.amounts, offerDiscount: tablePrice.offerDiscount, appliedOffer: tablePrice.offer, offerMode: choice?.mode || session?.offerMode || 'auto' },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Server error checking eligibility' });
  }
};
