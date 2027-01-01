const mongoose = require('mongoose');
const CustomerReview = require('../models/CustomerReview');
const Restaurant = require('../models/Restaurant');
const Table = require('../models/Table');
const Customer = require('../models/Customer');
const { emitToRestaurant } = require('../socket');
const { findOpenSession } = require('../services/tableSession');
const { cleanMobile: toMobile, dinerMobile } = require('../utils/dinerToken');

/**
 * Who is writing from this table: the phone's own verified number, or else the verified guest
 * whose bill is open there, because one check covers everyone at the table.
 */
async function resolveGuest(req, restaurantId, tableId) {
  const table = tableId && mongoose.isValidObjectId(tableId) ? await Table.findOne({ _id: tableId, restaurantId }) : null;
  const session = table ? await findOpenSession(restaurantId, table._id) : null;
  const own = dinerMobile(req);
  const shared = session?.customerMobile && (session.mobileVerified || session.orderIds?.length) ? toMobile(session.customerMobile) : null;
  return { table, session, own, mobile: own || shared };
}

// Helper to resolve restaurant by subdomain or ID
async function resolveRestaurant(subdomain, restaurantId) {
  if (subdomain) {
    const cleanSubdomain = subdomain.trim().toLowerCase();
    const r = await Restaurant.findOne({
      $or: [
        { 'website.subdomain': cleanSubdomain },
        { slug: cleanSubdomain }
      ]
    });
    if (r) return r;
  }

  if (restaurantId && mongoose.isValidObjectId(restaurantId)) {
    return await Restaurant.findById(restaurantId);
  }

  return null;
}

// @route   POST /api/reviews/public
// @desc    Submit customer review from table portal
// @access  Public
exports.createPublicReview = async (req, res) => {
  try {
    const {
      subdomain,
      restaurantId,
      tableId,
      tableName,
      customerName,
      rating,
      comment
    } = req.body;

    // Validate rating
    const numRating = Number(rating);
    if (!numRating || numRating < 1 || numRating > 5) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid rating between 1 and 5'
      });
    }

    // Resolve restaurant
    const restaurant = await resolveRestaurant(subdomain, restaurantId);
    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: 'Restaurant not found'
      });
    }

    const { table: resolvedTable, session, own, mobile: cleanMobile } = await resolveGuest(req, restaurant._id, tableId);
    if (!cleanMobile) {
      return res.status(403).json({
        success: false,
        errorType: 'MOBILE_NOT_VERIFIED',
        message: 'Please verify your mobile number to submit your review.'
      });
    }

    const resolvedTableName = resolvedTable?.tableNo || resolvedTable?.tableId || String(tableName || '').slice(0, 50);
    const typedName = String(customerName || '').trim().slice(0, 100);
    const known = await Customer.findOne({ restaurantId: restaurant._id, mobile: cleanMobile }).select('name').lean();
    const savedName = (toMobile(session?.customerMobile) === cleanMobile && session?.customerName) || known?.name || '';
    const displayName = typedName || savedName || `User ${cleanMobile.slice(-4)}`;

    // A friend on a shared number must not rename the guest who owns it.
    if (own) {
      await Customer.updateOne(
        { restaurantId: restaurant._id, mobile: own },
        {
          $setOnInsert: { firstVisitAt: new Date() },
          $set: { lastVisitAt: new Date(), isVerified: true, ...(typedName ? { name: typedName } : {}) }
        },
        { upsert: true }
      ).catch((e) => console.warn('Customer not updated with the review:', e.message));
    }

    // Create review
    const review = new CustomerReview({
      restaurantId: restaurant._id,
      tableId: resolvedTable?._id || null,
      tableName: resolvedTableName,
      sessionId: session?._id || null,
      customerName: displayName,
      customerMobile: cleanMobile,
      rating: numRating,
      comment: String(comment || '').trim(),
      status: 'pending',
      submittedAt: new Date()
    });

    await review.save();

    // Broadcast review to restaurant admin dashboard in real-time
    emitToRestaurant(restaurant._id, 'review:created', {
      id: review._id.toString(),
      _id: review._id.toString(),
      customerName: review.customerName,
      customerMobile: review.customerMobile,
      rating: review.rating,
      comment: review.comment,
      submittedAt: review.submittedAt.toISOString(),
      status: review.status,
      tableName: review.tableName
    });

    return res.status(201).json({
      success: true,
      message: 'Review submitted successfully! Thank you for your feedback.',
      data: {
        id: review._id.toString(),
        _id: review._id.toString(),
        customerName: review.customerName,
        rating: review.rating,
        comment: review.comment,
        submittedAt: review.submittedAt.toISOString(),
        status: review.status
      }
    });
  } catch (error) {
    console.error('Error submitting public review:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @route   GET /api/reviews/public/:subdomain
// @desc    Accepted reviews, plus this guest's own ones that still wait for approval. Never shows a number.
// @access  Public
exports.getPublicReviews = async (req, res) => {
  try {
    const { subdomain } = req.params;
    const restaurant = await resolveRestaurant(subdomain, null);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const { session, own } = await resolveGuest(req, restaurant._id, req.query.tableId);
    const reviewQuery = {
      restaurantId: restaurant._id,
      $or: [
        { status: 'accepted' },
        ...(own ? [{ customerMobile: own }] : []),
        ...(session ? [{ sessionId: session._id }] : [])
      ]
    };

    const reviews = await CustomerReview.find(reviewQuery)
      .sort({ submittedAt: -1 })
      .limit(50);

    return res.status(200).json({
      success: true,
      data: reviews.map((r) => ({
        id: r._id.toString(),
        name: r.customerName || (r.customerMobile ? `User ${r.customerMobile.slice(-4)}` : 'Guest'),
        rating: r.rating,
        comment: r.comment || '',
        status: r.status,
        tableName: r.tableName || '',
        createdAt: r.submittedAt.toISOString()
      }))
    });
  } catch (error) {
    console.error('Error fetching public reviews:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @route   GET /api/reviews
// @desc    Get paginated reviews and summary counts for restaurant admin
// @access  Private (Restaurant Admin)
exports.getAdminReviews = async (req, res) => {
  try {
    const restaurantId = req.user?.restaurantId || req.restaurant?._id;
    if (!restaurantId) {
      return res.status(401).json({ success: false, message: 'Restaurant identifier missing from token' });
    }

    const { status, rating, datePreset, dateFrom, dateTo, tzOffset, portfolioOnly, page = 1, pageSize = 10 } = req.query;
    const restObjId = new mongoose.Types.ObjectId(restaurantId);

    const query = { restaurantId: restObjId };

    if (status && status.trim()) {
      query.status = status.trim();
    }

    if (rating && String(rating).trim()) {
      query.rating = Number(rating);
    }

    if (portfolioOnly === 'true' || portfolioOnly === true) {
      query.selectedForPortfolio = true;
    }

    // Timezone offset in minutes (e.g. -330 for UTC+5:30 IST)
    const offsetMinutes = tzOffset !== undefined && tzOffset !== '' ? parseInt(tzOffset, 10) : -330;

    if (datePreset === 'today') {
      const now = new Date();
      // Calculate local midnight in client timezone
      const localNow = new Date(now.getTime() - offsetMinutes * 60 * 1000);
      const y = localNow.getUTCFullYear();
      const m = localNow.getUTCMonth();
      const d = localNow.getUTCDate();
      const startMs = Date.UTC(y, m, d) + offsetMinutes * 60 * 1000;
      const endMs = Date.UTC(y, m, d, 23, 59, 59, 999) + offsetMinutes * 60 * 1000;
      query.submittedAt = { $gte: new Date(startMs), $lte: new Date(endMs) };
    } else if (datePreset === 'yesterday') {
      const now = new Date();
      const localNow = new Date(now.getTime() - offsetMinutes * 60 * 1000);
      localNow.setUTCDate(localNow.getUTCDate() - 1);
      const y = localNow.getUTCFullYear();
      const m = localNow.getUTCMonth();
      const d = localNow.getUTCDate();
      const startMs = Date.UTC(y, m, d) + offsetMinutes * 60 * 1000;
      const endMs = Date.UTC(y, m, d, 23, 59, 59, 999) + offsetMinutes * 60 * 1000;
      query.submittedAt = { $gte: new Date(startMs), $lte: new Date(endMs) };
    } else if ((dateFrom && dateFrom.trim()) || (dateTo && dateTo.trim())) {
      query.submittedAt = {};
      if (dateFrom && dateFrom.trim()) {
        const str = dateFrom.trim();
        if (str.includes('T')) {
          query.submittedAt.$gte = new Date(str);
        } else {
          const [y, m, d] = str.split('-').map(Number);
          if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
            const startMs = Date.UTC(y, m - 1, d) + offsetMinutes * 60 * 1000;
            query.submittedAt.$gte = new Date(startMs);
          } else {
            query.submittedAt.$gte = new Date(`${str}T00:00:00.000Z`);
          }
        }
      }
      if (dateTo && dateTo.trim()) {
        const str = dateTo.trim();
        if (str.includes('T')) {
          query.submittedAt.$lte = new Date(str);
        } else {
          const [y, m, d] = str.split('-').map(Number);
          if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
            const endMs = Date.UTC(y, m - 1, d, 23, 59, 59, 999) + offsetMinutes * 60 * 1000;
            query.submittedAt.$lte = new Date(endMs);
          } else {
            query.submittedAt.$lte = new Date(`${str}T23:59:59.999Z`);
          }
        }
      }
    }

    const numPage = Math.max(1, parseInt(page, 10) || 1);
    const numPageSize = Math.max(1, parseInt(pageSize, 10) || 10);
    const skip = (numPage - 1) * numPageSize;

    // Fetch matching count and paginated items in parallel
    const [total, reviews, statsAgg] = await Promise.all([
      CustomerReview.countDocuments(query),
      CustomerReview.find(query)
        .sort({ submittedAt: -1 })
        .skip(skip)
        .limit(numPageSize),
      CustomerReview.aggregate([
        { $match: { restaurantId: restObjId } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
            accepted: { $sum: { $cond: [{ $eq: ['$status', 'accepted'] }, 1, 0] } },
            rejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
            portfolioSelected: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'accepted'] }, { $eq: ['$selectedForPortfolio', true] }] }, 1, 0] } }
          }
        }
      ])
    ]);

    const stats = statsAgg[0] || {
      total: 0,
      pending: 0,
      accepted: 0,
      rejected: 0,
      portfolioSelected: 0
    };
    if (stats.portfolioSelected === undefined) stats.portfolioSelected = 0;
    delete stats._id;

    const items = reviews.map((r) => ({
      id: r._id.toString(),
      _id: r._id.toString(),
      customerName: r.customerName || (r.customerMobile ? `User ${r.customerMobile.slice(-4)}` : 'Anonymous'),
      customerMobile: r.customerMobile,
      rating: r.rating,
      comment: r.comment || '',
      submittedAt: r.submittedAt.toISOString(),
      status: r.status,
      tableName: r.tableName || '',
      selectedForPortfolio: Boolean(r.selectedForPortfolio)
    }));

    return res.status(200).json({
      success: true,
      data: {
        items,
        total,
        stats,
        page: numPage,
        pageSize: numPageSize
      }
    });
  } catch (error) {
    console.error('Error fetching admin reviews:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @route   PATCH /api/reviews/:id/status
// @desc    Moderate a review (accept / reject)
// @access  Private (Restaurant Admin)
exports.moderateAdminReview = async (req, res) => {
  try {
    const restaurantId = req.user?.restaurantId || req.restaurant?._id;
    if (!restaurantId) {
      return res.status(401).json({ success: false, message: 'Restaurant identifier missing from token' });
    }
    const { id } = req.params;
    const { status } = req.body;

    if (!['accepted', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status. Must be "accepted" or "rejected"'
      });
    }

    const review = await CustomerReview.findOne({ _id: id, restaurantId });
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    if (review.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'This review has already been moderated.'
      });
    }

    review.status = status;
    await review.save();

    return res.status(200).json({
      success: true,
      message: `Review ${status} successfully.`,
      data: {
        id: review._id.toString(),
        _id: review._id.toString(),
        status: review.status
      }
    });
  } catch (error) {
    console.error('Error moderating review:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @route   PATCH /api/reviews/:id/toggle-portfolio
// @desc    Select / unselect an accepted review for the portfolio page (max 5)
// @access  Private (Restaurant Admin)
exports.togglePortfolioSelection = async (req, res) => {
  try {
    const restaurantId = req.user?.restaurantId || req.restaurant?._id;
    if (!restaurantId) {
      return res.status(401).json({ success: false, message: 'Restaurant identifier missing from token' });
    }
    const { id } = req.params;

    const review = await CustomerReview.findOne({ _id: id, restaurantId });
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    if (review.status !== 'accepted') {
      return res.status(400).json({
        success: false,
        message: 'Only accepted reviews can be featured on your portfolio website. Please accept this review first.'
      });
    }

    // If currently false and want to set true, check that current portfolio count < 5
    if (!review.selectedForPortfolio) {
      const selectedCount = await CustomerReview.countDocuments({
        restaurantId,
        status: 'accepted',
        selectedForPortfolio: true
      });

      if (selectedCount >= 5) {
        return res.status(400).json({
          success: false,
          message: 'You have already selected 5 top reviews for your portfolio page. Please unselect another review first.'
        });
      }

      review.selectedForPortfolio = true;
    } else {
      review.selectedForPortfolio = false;
    }

    await review.save();

    // Also get updated total portfolio count
    const totalSelected = await CustomerReview.countDocuments({
      restaurantId,
      status: 'accepted',
      selectedForPortfolio: true
    });

    return res.status(200).json({
      success: true,
      message: review.selectedForPortfolio
        ? 'Review selected for your portfolio website (Top 5).'
        : 'Review removed from portfolio selection.',
      data: {
        id: review._id.toString(),
        _id: review._id.toString(),
        selectedForPortfolio: review.selectedForPortfolio,
        totalSelected
      }
    });
  } catch (error) {
    console.error('Error toggling portfolio review selection:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
