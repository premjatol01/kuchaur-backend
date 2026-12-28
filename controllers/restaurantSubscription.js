const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const {
  BILLING_DURATIONS,
  TRIAL_DURATION,
  ensurePackagesSynced,
} = require('../constants/packagesCatalog');
const { sendNotification } = require('../utils/notificationHelper');
const Subscription = require('../models/Subscription');
const RenewalRequest = require('../models/RenewalRequest');
const SubscriptionTicket = require('../models/SubscriptionTicket');
const PlatformSettings = require('../models/PlatformSettings');
const { isFreeTrialPlan, computeTrialEligibility } = require('../utils/trialEligibility');

const GRACE_WINDOW_HOURS = 72;

/**
 * Helper to compute realtime subscription status, grace window, and lock state
 */
function computeRealtimeSub(sub, pendingPayment = null) {
  if (!sub || !sub.endDate) {
    const hasPending = Boolean(pendingPayment);
    const graceEnd = pendingPayment?.graceUntil ? new Date(pendingPayment.graceUntil) : null;
    const now = new Date();
    const inGrace = Boolean(hasPending && graceEnd && graceEnd > now);
    const graceHoursRemaining = inGrace
      ? Math.max(1, Math.ceil((graceEnd.getTime() - now.getTime()) / (1000 * 60 * 60)))
      : 0;

    return {
      status: inGrace ? 'grace' : 'pending',
      daysRemaining: 0,
      isExpired: false,
      isExpiring: false,
      isActive: inGrace,
      isInGraceWindow: inGrace,
      graceUntil: inGrace ? graceEnd : null,
      graceHoursRemaining,
      isLocked: false
    };
  }

  const now = new Date();
  const end = new Date(sub.endDate);
  const diffTime = end.getTime() - now.getTime();
  const daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  const isExpired = diffTime <= 0;
  const isExpiring = !isExpired && daysRemaining <= 7;

  const rawGrace = sub.graceUntil || pendingPayment?.graceUntil || null;
  const graceEnd = rawGrace ? new Date(rawGrace) : null;
  const isInGraceWindow = Boolean(isExpired && pendingPayment && graceEnd && graceEnd > now);
  const graceHoursRemaining = isInGraceWindow
    ? Math.max(1, Math.ceil((graceEnd.getTime() - now.getTime()) / (1000 * 60 * 60)))
    : 0;
  const isLocked = Boolean(isExpired && !isInGraceWindow);
  const isActive = Boolean(!isExpired || isInGraceWindow);

  let computedStatus = 'active';
  if (isInGraceWindow) computedStatus = 'grace';
  else if (isExpired) computedStatus = 'expired';
  else if (isExpiring) computedStatus = 'expiring';

  return {
    status: computedStatus,
    daysRemaining: Math.max(0, daysRemaining),
    isExpired,
    isExpiring,
    isActive,
    isInGraceWindow,
    graceUntil: isInGraceWindow ? graceEnd : null,
    graceHoursRemaining,
    isLocked
  };
}

// @desc    Get restaurant subscription overview, packages, payment config, history, and tickets
// @route   GET /api/restaurant/subscription
// @access  Private (Restaurant Admin)
exports.getSubscriptionOverview = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId).populate('subscription.packageId');
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    // Pending payment request (needed before computing grace status)
    const pendingPayment = await RenewalRequest.findOne({
      restaurantId,
      status: 'pending'
    }).sort({ createdAt: -1 });

    // Compute realtime status & grace state for restaurant subscription
    const rawSub = restaurant.subscription ? restaurant.subscription.toObject() : {};
    const realtime = computeRealtimeSub(rawSub, pendingPayment);
    const subscription = {
      ...rawSub,
      status: realtime.status,
      daysRemaining: realtime.daysRemaining,
      isExpired: realtime.isExpired,
      isExpiring: realtime.isExpiring,
      isActive: realtime.isActive,
      isInGraceWindow: realtime.isInGraceWindow,
      graceUntil: realtime.graceUntil,
      graceHoursRemaining: realtime.graceHoursRemaining,
      isLocked: realtime.isLocked
    };

    // If packageId is populated, pull maxTables & features
    if (restaurant.subscription?.packageId) {
      const pkg = restaurant.subscription.packageId;
      subscription.maxTables = pkg.maxTables;
      subscription.features = pkg.features || [];
      subscription.description = pkg.description;
    }

    await ensurePackagesSynced();

    // Available Packages from database
    const packages = await Package.find({ status: 'active' }).sort({ price: 1, createdAt: 1 });

    // Payment Config from Platform Settings
    const settings = await PlatformSettings.findOne({});
    const paymentConfig = {
      paymentQrUrl: settings?.paymentQrUrl || null,
      paymentUpiId: settings?.paymentUpiId || 'kuchaur@upi',
      paymentAccountName: settings?.paymentAccountName || 'KuchAur Technologies',
      paymentBankDetails: settings?.paymentBankDetails || '',
      paymentInstructions: settings?.paymentInstructions || 'Scan the QR code, pay the amount, and upload the screenshot with transaction reference / UTR number.'
    };

    // Payment / Request History
    const history = await RenewalRequest.find({ restaurantId }).sort({ createdAt: -1 });
    const latestRequest = history[0] || null;
    const latestRejectedRequest =
      !pendingPayment && latestRequest?.status === 'rejected' ? latestRequest : null;

    // Support Tickets
    const tickets = await SubscriptionTicket.find({ restaurantId }).sort({ createdAt: -1 });
    const trialEligibility = await computeTrialEligibility(restaurant);

    res.status(200).json({
      success: true,
      data: {
        restaurant: {
          id: restaurant._id,
          name: restaurant.name,
          adminName: restaurant.admin?.name || req.user.name,
          adminEmail: restaurant.admin?.email || req.user.email,
          adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || ''
        },
        subscription,
        trialEligibility,
        packages,
        durations: BILLING_DURATIONS,
        trialDuration: TRIAL_DURATION,
        paymentConfig,
        hasPendingPayment: Boolean(pendingPayment),
        pendingPayment,
        latestRejectedRequest,
        history,
        tickets
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit payment screenshot for manual verification
// @route   POST /api/restaurant/subscription/payment
// @access  Private (Restaurant Admin)
exports.submitPaymentProof = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const {
      packageId,
      packageName,
      duration,
      durationDays,
      durationDisplay,
      amount,
      transactionRef,
      userNote,
      requestType
    } = req.body;

    const numAmount = Number(amount) || 0;
    const isFreeTrial = isFreeTrialPlan({ packageName, price: numAmount, duration });

    // Prevent switching to another request while a paid verification is already pending
    const pendingExisting = await RenewalRequest.findOne({ restaurantId, status: 'pending' });
    if (pendingExisting) {
      return res.status(400).json({
        success: false,
        message: 'A payment verification request is already pending. Super admin will review it shortly.'
      });
    }

    // --- INSTANT 1-MONTH FREE TRIAL ACTIVATION ---
    if (isFreeTrial) {
      const eligibility = await computeTrialEligibility(restaurant);
      if (!eligibility.isEligible) {
        return res.status(400).json({
          success: false,
          code: 'TRIAL_NOT_ELIGIBLE',
          reason: eligibility.reason,
          message: eligibility.message
        });
      }

      let pkg = null;
      if (packageId) pkg = await Package.findById(packageId);
      if (!pkg) pkg = await Package.findOne({ name: /1 Month Free Trial/i });

      const trialDays = 30;
      const now = new Date();
      const endDate = new Date(now);
      endDate.setDate(endDate.getDate() + trialDays);

      // Directly update restaurant subscription and permanently mark one-time trial used
      restaurant.subscription = {
        packageId: pkg?._id || null,
        packageName: pkg?.name || '1 Month Free Trial',
        duration: '30_days',
        durationDisplay: '30 Days Free Trial',
        price: 0,
        startDate: now,
        endDate: endDate,
        status: 'active',
        graceUntil: null
      };
      restaurant.hasUsedFreeTrial = true;
      restaurant.trialUsedAt = restaurant.trialUsedAt || now;
      await restaurant.save();

      // Deactivate any old active subscription record
      await Subscription.updateMany(
        { restaurantId: restaurant._id, status: 'active' },
        { $set: { status: 'cancelled' } }
      );

      const sub = await Subscription.create({
        restaurantId: restaurant._id,
        restaurantName: restaurant.name,
        adminName: restaurant.admin?.name || req.user.name,
        adminEmail: restaurant.admin?.email || req.user.email,
        packageId: pkg?._id,
        packageName: pkg?.name || '1 Month Free Trial',
        duration: trialDays,
        durationDisplay: '30 Days Free Trial',
        startDate: now,
        endDate: endDate,
        price: 0,
        status: 'active',
        features: pkg?.features || []
      });

      sendNotification({
        recipientType: 'super_admin',
        category: 'subscription',
        title: 'Free Trial Activated',
        message: `${restaurant.name} activated their 1-Month Free Trial.`,
        actionUrl: '/subscriptions',
        metadata: { restaurantId: restaurant._id, planName: '1-Month Free Trial' }
      }).catch((err) => console.error(err?.message));

      return res.status(200).json({
        success: true,
        data: sub,
        message: '🎉 Congratulations! Your 1-Month Free Trial has been activated successfully with full features for 30 days!'
      });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload your payment screenshot.' });
    }

    const screenshotUrl = req.file.fileUrl || `/uploads/subscription-proofs/${req.file.filename}`;
    const graceUntil = new Date(Date.now() + GRACE_WINDOW_HOURS * 60 * 60 * 1000);

    const renewal = await RenewalRequest.create({
      restaurantId,
      restaurantName: restaurant.name,
      adminName: restaurant.admin?.name || req.user.name,
      adminEmail: restaurant.admin?.email || req.user.email,
      adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || '',
      packageId: packageId || null,
      planName: packageName || restaurant.subscription?.packageName || 'Subscription Plan',
      duration: duration || '3_months',
      durationDays: Number(durationDays) || 90,
      durationDisplay: durationDisplay || `${durationDays || 90} Days`,
      amount: Number(amount) || 0,
      transactionRef: (transactionRef || '').trim(),
      screenshotUrl,
      screenshot: {
        name: req.file.originalname,
        size: req.file.size,
        type: req.file.mimetype,
        url: screenshotUrl
      },
      requestType: requestType || 'renew',
      userNote: (userNote || '').trim(),
      graceUntil,
      status: 'pending'
    });

    if (!restaurant.subscription) restaurant.subscription = {};
    restaurant.subscription.graceUntil = graceUntil;
    await restaurant.save();

    sendNotification({
      recipientType: 'super_admin',
      category: 'subscription',
      title: 'New Subscription Payment Proof',
      message: `${restaurant.name} submitted payment proof of ₹${renewal.amount} for ${renewal.planName}.`,
      actionUrl: '/subscriptions',
      metadata: { renewalId: renewal._id, restaurantId: restaurant._id, amount: renewal.amount }
    }).catch((err) => console.error(err?.message));

    res.status(201).json({
      success: true,
      data: renewal,
      graceHours: GRACE_WINDOW_HOURS,
      graceUntil,
      message: `Payment screenshot submitted! Your service stays active under a ${GRACE_WINDOW_HOURS}-hour verification grace window while Super Admin verifies your payment.`
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Raise a support ticket / note regarding subscription
// @route   POST /api/restaurant/subscription/ticket
// @access  Private (Restaurant Admin)
exports.createTicket = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const { subject, message, paymentRequestId } = req.body;
    if (!subject || !subject.trim()) {
      return res.status(400).json({ success: false, message: 'Ticket subject is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Ticket message is required' });
    }

    const count = await SubscriptionTicket.countDocuments();
    const ticketNumber = `TKT-${1000 + count + 1}`;

    const ticket = await SubscriptionTicket.create({
      ticketNumber,
      restaurantId,
      restaurantName: restaurant.name,
      adminName: restaurant.admin?.name || req.user.name,
      adminEmail: restaurant.admin?.email || req.user.email,
      adminPhone: restaurant.admin?.phone || restaurant.contact?.phone || '',
      subject: subject.trim(),
      message: message.trim(),
      paymentRequestId: paymentRequestId || null,
      status: 'open'
    });

    sendNotification({
      recipientType: 'super_admin',
      category: 'ticket',
      title: `Support Ticket: ${ticketNumber}`,
      message: `${restaurant.name}: "${ticket.subject}"`,
      actionUrl: '/subscriptions',
      metadata: { ticketId: ticket._id, restaurantId: restaurant._id }
    }).catch((err) => console.error(err?.message));

    res.status(201).json({
      success: true,
      data: ticket,
      message: `Ticket ${ticketNumber} raised successfully. Super admin will review it.`
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get support tickets for restaurant
// @route   GET /api/restaurant/subscription/tickets
// @access  Private (Restaurant Admin)
exports.getTickets = async (req, res) => {
  try {
    const restaurantId = req.user.restaurantId;
    const tickets = await SubscriptionTicket.find({ restaurantId }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: tickets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
