const Subscription = require('../models/Subscription');
const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const RenewalRequest = require('../models/RenewalRequest');
const SubscriptionTicket = require('../models/SubscriptionTicket');
const PlatformSettings = require('../models/PlatformSettings');
const Invoice = require('../models/Invoice');
const { sendNotification } = require('../utils/notificationHelper');
const { fail, handle } = require('../utils/httpError');
const { DAY } = require('../services/access');
const { sellPlan } = require('../services/sell');
const {
  mirrorLedger, orderFor, findTier, createInvoice, recordPayment, voidInvoice, voidOpenInvoices, logEvent, showDate, isTrialPackage,
} = require('../services/billing');

const who = (req) => req.user?.name || 'Super admin';

// Real status of a subscription row, worked out from its dates
function computeRealtimeStatus(sub) {
  if (['cancelled', 'replaced'].includes(sub.status)) return sub.status;
  const now = new Date();
  const end = new Date(sub.endDate);
  if (sub.status === 'scheduled' || new Date(sub.startDate) > now) return 'scheduled';
  if (end < now) return 'expired';
  return Math.ceil((end - now) / DAY) <= 7 ? 'expiring' : 'active';
}

// Adds a row for restaurants that have a plan but no row in this list yet
async function syncMissingSubscriptions() {
  try {
    const listed = await Subscription.distinct('restaurantId', { status: { $ne: 'scheduled' } });
    const missing = await Restaurant.find({
      _id: { $nin: listed },
      'subscription.packageName': { $exists: true, $nin: ['', null] },
    }).select('_id').lean();
    for (const { _id } of missing) await mirrorLedger(_id);
  } catch (err) {
    console.warn('Subscription auto-sync warning:', err.message);
  }
}

// @desc    Get all subscriptions with filters, search, pagination, and summary metrics
// @route   GET /api/subscriptions
// @access  Private (Super Admin)
exports.getSubscriptions = async (req, res) => {
  try {
    await syncMissingSubscriptions();

    const { 
      search, 
      status, 
      package: pkgFilter, 
      duration, 
      page = 1, 
      limit = 10 
    } = req.query;

    // Rows replaced by a newer plan are history and stay out of this list
    const query = { status: { $ne: 'replaced' } };

    // Search filter
    if (search) {
      const text = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$and = [{ $or: ['restaurantName', 'adminName', 'adminEmail', 'packageName'].map((field) => ({ [field]: { $regex: text, $options: 'i' } })) }];
    }

    // Package filter
    if (pkgFilter) {
      query.packageName = String(pkgFilter);
    }

    // Duration filter
    if (duration) {
      query.duration = Number(duration);
    }

    // Status filter
    const now = new Date();
    const sevenDaysLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    if (status) {
      if (status === 'active') {
        query.status = 'active';
        query.startDate = { $lte: now };
        query.endDate = { $gte: now };
      } else if (status === 'expiring') {
        query.status = 'active';
        query.startDate = { $lte: now };
        query.endDate = { $gte: now, $lte: sevenDaysLater };
      } else if (status === 'expired') {
        query.$or = [
          { status: 'expired' },
          { status: 'active', endDate: { $lt: now } }
        ];
      } else if (status === 'cancelled') {
        query.status = 'cancelled';
      } else if (status === 'scheduled') {
        query.status = 'scheduled';
      }
    }

    // Pagination
    const pageNum = Math.max(1, Number(page));
    const limitNum = Math.max(1, Number(limit));
    const startIndex = (pageNum - 1) * limitNum;

    const total = await Subscription.countDocuments(query);
    const subscriptions = await Subscription.find(query)
      .sort({ createdAt: -1 })
      .skip(startIndex)
      .limit(limitNum);

    // Compute summary metrics across all subscriptions
    const allSubs = await Subscription.find({ status: { $ne: 'replaced' } }).select('status startDate endDate').lean();
    let activeCount = 0;
    let expiringCount = 0;
    let expiredCount = 0;

    allSubs.forEach((sub) => {
      const computed = computeRealtimeStatus(sub);
      if (computed === 'active') activeCount++;
      else if (computed === 'expiring') expiringCount++;
      else if (computed === 'expired' || computed === 'cancelled') expiredCount++;
    });

    // Query pending payment verification requests
    const pendingPayments = await RenewalRequest.find({ status: 'pending' }).sort({ createdAt: -1 });

    // Map realtime status and attach pendingPayment info
    const data = subscriptions.map((sub) => {
      const doc = sub.toObject();
      doc.realtimeStatus = computeRealtimeStatus(sub);
      if (doc.realtimeStatus === 'expired') {
        doc.status = 'expired';
      } else if (doc.status === 'active' && doc.realtimeStatus === 'expiring') {
        doc.status = 'expiring';
      }

      // Check if this restaurant has a pending payment verification
      const pending = pendingPayments.find(
        (p) => String(p.restaurantId) === String(sub.restaurantId)
      );
      if (pending) {
        const pendingObj = pending.toObject();
        const graceEnd = pendingObj.graceUntil ? new Date(pendingObj.graceUntil) : null;
        const isInGraceWindow = Boolean(doc.realtimeStatus === 'expired' && graceEnd && graceEnd > now);
        const graceHoursRemaining = isInGraceWindow
          ? Math.max(1, Math.ceil((graceEnd.getTime() - now.getTime()) / (1000 * 60 * 60)))
          : 0;
        doc.hasPendingPayment = true;
        doc.pendingPayment = {
          ...pendingObj,
          isInGraceWindow,
          graceHoursRemaining,
        };
        doc.isInGraceWindow = isInGraceWindow;
        doc.graceUntil = graceEnd;
        doc.graceHoursRemaining = graceHoursRemaining;
      } else {
        doc.hasPendingPayment = false;
        doc.pendingPayment = null;
        doc.isInGraceWindow = false;
        doc.graceUntil = null;
        doc.graceHoursRemaining = 0;
      }

      return doc;
    });

    res.status(200).json({
      success: true,
      data,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
      },
      summary: {
        total: allSubs.length,
        active: activeCount,
        expiring: expiringCount,
        expired: expiredCount,
        pendingVerification: pendingPayments.length
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get summary statistics
// @route   GET /api/subscriptions/summary
// @access  Private (Super Admin)
exports.getSubscriptionSummary = async (req, res) => {
  try {
    await syncMissingSubscriptions();

    const allSubs = await Subscription.find({ status: { $ne: 'replaced' } }).select('status startDate endDate').lean();
    let activeCount = 0;
    let expiringCount = 0;
    let expiredCount = 0;

    allSubs.forEach((sub) => {
      const computed = computeRealtimeStatus(sub);
      if (computed === 'active') activeCount++;
      else if (computed === 'expiring') expiringCount++;
      else if (computed === 'expired' || computed === 'cancelled') expiredCount++;
    });

    const pendingVerification = await RenewalRequest.countDocuments({ status: 'pending' });

    res.status(200).json({
      success: true,
      data: {
        total: allSubs.length,
        active: activeCount,
        expiring: expiringCount,
        expired: expiredCount,
        pendingVerification
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get single subscription
// @route   GET /api/subscriptions/:id
// @access  Private (Super Admin)
exports.getSubscription = async (req, res) => {
  try {
    const sub = await Subscription.findById(req.params.id);
    if (!sub) {
      return res.status(404).json({ success: false, message: 'Subscription not found' });
    }
    const doc = sub.toObject();
    doc.realtimeStatus = computeRealtimeStatus(sub);
    res.status(200).json({ success: true, data: doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

async function restaurantOf(id) {
  const restaurant = id ? await Restaurant.findById(id) : null;
  if (!restaurant) fail(404, 'Restaurant not found');
  return restaurant;
}

async function rowWithRestaurant(id) {
  const row = await Subscription.findById(id);
  if (!row) fail(404, 'Subscription not found');
  if (row.status === 'replaced') fail(409, 'This plan was replaced by a newer one. Refresh the list.');
  return { row, restaurant: await restaurantOf(row.restaurantId) };
}

async function resolvePackageId({ packageId, packageName }) {
  if (packageId) return packageId;
  const pkg = packageName
    ? await Package.findOne({ name: String(packageName) }).collation({ locale: 'en', strength: 2 }).select('_id').lean()
    : null;
  if (!pkg) fail(404, 'Package not found');
  return pkg._id;
}

/** How the plan is paid, as sent by the super admin forms. */
const paymentFrom = (body) => ({
  mode: body.paymentMode || 'paid',
  method: body.paymentMethod || 'other',
  reference: String(body.paymentReference || '').trim(),
  discount: Number(body.discount) || 0,
  note: String(body.note || '').trim(),
});

const currentRow = (restaurantId) =>
  Subscription.findOne({ restaurantId, status: { $nin: ['replaced'] } }).sort({ updatedAt: -1 });

// @desc    Give a restaurant a plan
// @route   POST /api/subscriptions
exports.assignSubscription = handle(async (req, res) => {
  const restaurant = await restaurantOf(req.body.restaurantId);
  const packageId = await resolvePackageId(req.body);
  const { duration, startDate } = req.body;
  // A plain date from the form means the start of that day in India.
  const from = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? new Date(`${startDate}T00:00:00+05:30`) : startDate;
  const sold = await sellPlan({ restaurant, packageId, duration, startDate: from, startNow: true, by: who(req), ...paymentFrom(req.body) });
  res.status(201).json({ success: true, data: await currentRow(restaurant._id), invoice: sold.invoice || null, message: sold.message });
});

// @desc    Add time to the current plan
// @route   POST /api/subscriptions/:id/renew
exports.renewSubscription = handle(async (req, res) => {
  const { row, restaurant } = await rowWithRestaurant(req.params.id);
  if (row.status === 'scheduled') fail(409, 'This plan has not started yet');
  const sold = await sellPlan({
    restaurant, packageId: row.packageId, duration: req.body.durationDays || req.body.duration, by: who(req), ...paymentFrom(req.body),
  });
  res.json({ success: true, data: await currentRow(restaurant._id), invoice: sold.invoice || null, message: sold.message });
});

// @desc    Move to another plan. Starts now unless `atEnd` is sent for a smaller plan.
// @route   PATCH /api/subscriptions/:id/package
exports.changePackage = handle(async (req, res) => {
  const { row, restaurant } = await rowWithRestaurant(req.params.id);
  const packageId = await resolvePackageId(req.body);
  const target = await Package.findById(packageId).lean();
  if (!target) fail(404, 'Package not found');
  const duration = req.body.durationDays || req.body.duration
    || (target.pricing.find((t) => t.durationDays === row.duration) || target.pricing[0])?.durationDays;
  const sold = await sellPlan({ restaurant, packageId, duration, startNow: !req.body.atEnd, atEnd: Boolean(req.body.atEnd), by: who(req), ...paymentFrom(req.body) });
  res.json({ success: true, data: await currentRow(restaurant._id), invoice: sold.invoice || null, message: sold.message });
});

// @desc    Cancel now, or stop at the end of the paid period with { when: 'end' }
// @route   PATCH /api/subscriptions/:id/cancel
exports.cancelSubscription = handle(async (req, res) => {
  const { row, restaurant } = await rowWithRestaurant(req.params.id);
  if (row.status === 'cancelled') fail(409, 'This subscription is already cancelled');

  if (row.status === 'scheduled') {
    row.status = 'cancelled';
    await row.save();
    logEvent(restaurant._id, `${row.packageName} booked for ${showDate(row.startDate)} was cancelled`, who(req));
    return res.json({ success: true, data: row, message: 'The booked plan is cancelled. Refund the payment separately if one was made.' });
  }

  const atEnd = req.body?.when === 'end';
  if (atEnd && new Date(row.endDate) <= new Date()) fail(409, 'This plan has already ended');
  await Restaurant.updateOne(
    { _id: restaurant._id },
    { $set: atEnd ? { 'subscription.cancelAtEnd': true } : { 'subscription.status': 'cancelled', 'subscription.graceUntil': null } }
  );
  await mirrorLedger(restaurant._id);
  await voidOpenInvoices(restaurant._id, { reason: 'Subscription cancelled', by: who(req) });
  const message = atEnd ? `Plan will stop on ${showDate(row.endDate)}` : 'Subscription cancelled';
  logEvent(restaurant._id, message, who(req));
  sendNotification({
    recipientType: 'restaurant', restaurantId: restaurant._id, category: 'subscription',
    title: atEnd ? 'Plan will not renew' : 'Subscription cancelled',
    message: atEnd ? `Your plan stays active until ${showDate(row.endDate)}.` : 'Your subscription has been cancelled. Contact KuchAur support to start again.',
    actionUrl: '/subscription', metadata: { subscriptionId: row._id },
  });
  res.json({ success: true, data: await Subscription.findById(row._id), message });
});

// @desc    Undo a cancellation while paid time is left
// @route   PATCH /api/subscriptions/:id/reactivate
exports.reactivateSubscription = handle(async (req, res) => {
  const { row, restaurant } = await rowWithRestaurant(req.params.id);
  const sub = restaurant.subscription;
  if (String(sub?.packageId || '') !== String(row.packageId) || Math.abs(new Date(sub?.startDate || 0) - row.startDate) > DAY) {
    fail(409, `This is an older plan. ${restaurant.name} is now on ${sub?.packageName || 'no plan'}.`);
  }
  if (!sub.endDate || new Date(sub.endDate) <= new Date()) fail(409, 'This plan has no paid time left. Use Renew instead.');
  await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'subscription.status': 'active', 'subscription.cancelAtEnd': false } });
  await mirrorLedger(restaurant._id);
  logEvent(restaurant._id, 'Cancellation undone', who(req));
  sendNotification({
    recipientType: 'restaurant', restaurantId: restaurant._id, category: 'subscription',
    title: 'Subscription active again', message: `Your plan is active until ${showDate(sub.endDate)}.`,
    actionUrl: '/subscription', metadata: { subscriptionId: row._id },
  });
  res.json({ success: true, data: await Subscription.findById(row._id), message: 'Subscription is active again' });
});

// @desc    Get all payment verification requests (pending / confirmed / rejected)
// @route   GET /api/subscriptions/payment-requests
// @access  Private (Super Admin)
exports.getPaymentRequests = async (req, res) => {
  try {
    const { status, search } = req.query;
    const query = {};
    if (status) query.status = status;
    if (search) {
      query.$or = [
        { restaurantName: { $regex: search, $options: 'i' } },
        { adminName: { $regex: search, $options: 'i' } },
        { transactionRef: { $regex: search, $options: 'i' } },
        { planName: { $regex: search, $options: 'i' } }
      ];
    }
    const requests = await RenewalRequest.find(query).sort({ createdAt: -1 });
    const now = new Date();
    const enriched = requests.map((reqDoc) => {
      const obj = reqDoc.toObject();
      const graceEnd = obj.graceUntil ? new Date(obj.graceUntil) : null;
      const isInGraceWindow = Boolean(obj.status === 'pending' && graceEnd && graceEnd > now);
      obj.isInGraceWindow = isInGraceWindow;
      obj.graceHoursRemaining = isInGraceWindow
        ? Math.max(1, Math.ceil((graceEnd.getTime() - now.getTime()) / (1000 * 60 * 60)))
        : 0;
      return obj;
    });
    res.status(200).json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Review payment request (confirm or reject)
// @route   PATCH /api/subscriptions/payment-requests/:id
// @access  Private (Super Admin)
exports.reviewPaymentRequest = handle(async (req, res) => {
  const { status, reviewNote } = req.body;
  const finalStatus = status === 'approved' ? 'confirmed' : status;
  if (!['confirmed', 'rejected'].includes(finalStatus)) fail(400, 'Choose confirm or reject');

  // Only one person can review a request, and only once.
  const request = await RenewalRequest.findOneAndUpdate(
    { _id: req.params.id, status: 'pending' },
    { $set: { status: finalStatus, reviewNote: reviewNote || '', reviewedAt: new Date(), reviewedBy: who(req) } },
    { returnDocument: 'after' }
  );
  if (!request) {
    const existing = await RenewalRequest.findById(req.params.id).select('status');
    if (!existing) fail(404, 'Payment request not found');
    fail(409, `This payment was already ${existing.status}`);
  }

  try {
    if (finalStatus === 'confirmed') await confirmProof(request, who(req));
    else {
      await Restaurant.updateOne({ _id: request.restaurantId }, { $set: { 'subscription.graceUntil': null } });
      const invoice = request.invoiceId && (await Invoice.findById(request.invoiceId));
      if (invoice?.status === 'issued' && invoice.source === 'checkout') {
        await voidInvoice(invoice, { reason: 'Payment proof rejected', by: who(req) }).catch((e) => console.warn('[Billing]', e.message));
      }
    }
  } catch (error) {
    // Nothing was activated, so put the request back in the queue.
    await RenewalRequest.updateOne({ _id: request._id }, { $set: { status: 'pending' } });
    throw error;
  }

  sendNotification({
    recipientType: 'restaurant',
    restaurantId: request.restaurantId,
    category: 'subscription',
    title: finalStatus === 'confirmed' ? 'Payment confirmed' : 'Payment not confirmed',
    message: finalStatus === 'confirmed'
      ? `Your payment for ${request.planName} is confirmed.`
      : `Your payment could not be confirmed: ${reviewNote || 'please contact KuchAur support.'}`,
    actionUrl: '/subscription',
    metadata: { renewalId: request._id, status: finalStatus },
  });

  res.json({ success: true, data: request, message: finalStatus === 'confirmed' ? 'Payment confirmed and plan updated' : 'Payment rejected' });
});

async function confirmProof(request, by) {
  let invoiceId = request.invoiceId;
  if (!invoiceId) {
    // Sent before invoices existed: bill exactly what the restaurant was shown and paid.
    const restaurant = await restaurantOf(request.restaurantId);
    const pkg = await Package.findById(await resolvePackageId({ packageId: request.packageId || restaurant.subscription?.packageId, packageName: request.planName })).lean();
    if (!pkg || isTrialPackage(pkg)) fail(409, 'The plan on this request is no longer available. Assign a plan instead.');
    const tier = findTier(pkg, request.durationDays);
    const order = orderFor(pkg, { ...tier, price: request.amount });
    const same = String(restaurant.subscription?.packageId || '') === String(pkg._id);
    const invoice = await createInvoice({
      restaurant, kind: same ? 'renew' : 'start', order, source: 'checkout', by,
      lines: [{ label: `Subscription: ${pkg.name}, ${tier.durationDisplay}`, amount: request.amount }],
    });
    invoiceId = invoice._id;
    await RenewalRequest.updateOne({ _id: request._id }, { $set: { invoiceId } });
  }
  await recordPayment({ invoiceId, method: 'upi', reference: request.transactionRef || '', by });
}

// @desc    Get all subscription support tickets
// @route   GET /api/subscriptions/tickets
// @access  Private (Super Admin)
exports.getTickets = async (req, res) => {
  try {
    const { status, search } = req.query;
    const query = {};
    if (status) query.status = status;
    if (search) {
      query.$or = [
        { restaurantName: { $regex: search, $options: 'i' } },
        { subject: { $regex: search, $options: 'i' } },
        { ticketNumber: { $regex: search, $options: 'i' } }
      ];
    }
    const tickets = await SubscriptionTicket.find(query).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: tickets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update ticket status and add reply
// @route   PATCH /api/subscriptions/tickets/:id
// @access  Private (Super Admin)
exports.updateTicket = async (req, res) => {
  try {
    const { status, adminReply } = req.body;
    const ticket = await SubscriptionTicket.findById(req.params.id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }
    if (status) ticket.status = status;
    if (adminReply !== undefined) {
      ticket.adminReply = adminReply;
      ticket.repliedAt = new Date();
    }
    await ticket.save();
    res.status(200).json({ success: true, data: ticket, message: 'Ticket updated successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get payment config for manual QR payments
// @route   GET /api/subscriptions/payment-config
// @access  Private (Super Admin)
exports.getPaymentConfig = async (req, res) => {
  try {
    const settings = await PlatformSettings.findOne({});
    res.status(200).json({
      success: true,
      data: {
        paymentQrUrl: settings?.paymentQrUrl || null,
        paymentUpiId: settings?.paymentUpiId || 'kuchaur@upi',
        paymentAccountName: settings?.paymentAccountName || 'KuchAur Technologies',
        paymentBankDetails: settings?.paymentBankDetails || '',
        paymentInstructions: settings?.paymentInstructions || ''
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update payment config (QR code, UPI ID, etc.)
// @route   PUT /api/subscriptions/payment-config
// @access  Private (Super Admin)
exports.updatePaymentConfig = async (req, res) => {
  try {
    const { paymentUpiId, paymentAccountName, paymentBankDetails, paymentInstructions } = req.body;
    let settings = await PlatformSettings.findOne({});
    if (!settings) {
      settings = new PlatformSettings({ platformName: 'KuchAur' });
    }

    if (req.file) {
      settings.paymentQrUrl = `/uploads/payment-qr/${req.file.filename}`;
    } else if (req.body.paymentQrUrl !== undefined) {
      settings.paymentQrUrl = req.body.paymentQrUrl;
    }

    if (paymentUpiId !== undefined) settings.paymentUpiId = paymentUpiId;
    if (paymentAccountName !== undefined) settings.paymentAccountName = paymentAccountName;
    if (paymentBankDetails !== undefined) settings.paymentBankDetails = paymentBankDetails;
    if (paymentInstructions !== undefined) settings.paymentInstructions = paymentInstructions;

    await settings.save();
    res.status(200).json({
      success: true,
      data: {
        paymentQrUrl: settings.paymentQrUrl,
        paymentUpiId: settings.paymentUpiId,
        paymentAccountName: settings.paymentAccountName,
        paymentBankDetails: settings.paymentBankDetails,
        paymentInstructions: settings.paymentInstructions
      },
      message: 'Payment configuration updated successfully'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
