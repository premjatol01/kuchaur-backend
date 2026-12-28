const Subscription = require('../models/Subscription');
const RenewalRequest = require('../models/RenewalRequest');

function isFreeTrialPlan({ packageName = '', price = null, duration = '' } = {}) {
  const pkgLower = String(packageName || '').trim().toLowerCase();
  const durLower = String(duration || '').trim().toLowerCase();
  if (durLower === 'free_trial' || durLower === '30_days') return true;
  if (pkgLower === 'free_trial' || pkgLower.includes('trial')) return true;
  if (price !== null && price !== undefined && price !== '' && Number(price) === 0 && !pkgLower.includes('starter') && !pkgLower.includes('growth') && !pkgLower.includes('standard') && !pkgLower.includes('enterprise')) {
    return true;
  }
  return false;
}

async function computeTrialEligibility(restaurant) {
  if (!restaurant?._id) {
    return {
      isEligible: true,
      reason: 'available',
      message: '1-Month Free Trial is available for your restaurant.',
      hasUsedFreeTrial: false,
      hasPaidHistory: false,
      isOnTrialNow: false,
    };
  }

  const restaurantId = restaurant._id;
  const [historicalSubs, paidRenewals] = await Promise.all([
    Subscription.find({ restaurantId }).select('packageName price duration status endDate').lean(),
    RenewalRequest.find({
      restaurantId,
      amount: { $gt: 0 },
      status: { $in: ['pending', 'confirmed'] },
    })
      .select('_id status amount')
      .lean(),
  ]);

  const anyTrialSub = historicalSubs.some((sub) =>
    isFreeTrialPlan({ packageName: sub.packageName, price: sub.price })
  );
  const anyPaidSub = historicalSubs.some((sub) => Number(sub.price || 0) > 0);
  const anyPaidRenewal = paidRenewals.length > 0;

  const currentPkgName = String(restaurant.subscription?.packageName || '');
  const currentPrice = Number(restaurant.subscription?.price || 0);
  const currentIsTrial = Boolean(
    currentPkgName && isFreeTrialPlan({ packageName: currentPkgName, price: currentPrice })
  );
  const currentIsPaid = Boolean(currentPkgName && !currentIsTrial && currentPrice > 0);

  const hasPaidHistory = Boolean(
    restaurant.hasPaidHistory || anyPaidSub || anyPaidRenewal || currentIsPaid
  );
  const hasUsedFreeTrial = Boolean(
    restaurant.hasUsedFreeTrial || anyTrialSub || currentIsTrial
  );

  const now = new Date();
  const currentEnd = restaurant.subscription?.endDate ? new Date(restaurant.subscription.endDate) : null;
  const isOnTrialNow = Boolean(
    currentIsTrial &&
      currentEnd &&
      currentEnd > now &&
      restaurant.subscription?.status !== 'cancelled'
  );

  const isEligible = !hasUsedFreeTrial && !hasPaidHistory;

  let reason = 'available';
  let message = '1-Month Free Trial is available for new restaurants.';

  if (hasPaidHistory) {
    reason = 'paid_plan_used';
    message =
      'Free Trial is only available for new accounts before purchasing a paid plan. Please select a paid subscription plan.';
  } else if (isOnTrialNow) {
    reason = 'trial_active';
    message =
      'Your 1-Month Free Trial is currently active. Choose a paid plan when you are ready to upgrade.';
  } else if (hasUsedFreeTrial) {
    reason = 'trial_already_used';
    message =
      'Your restaurant has already used its one-time 1-Month Free Trial. Please select a paid plan to continue.';
  }

  return {
    isEligible,
    reason,
    message,
    hasUsedFreeTrial,
    hasPaidHistory,
    isOnTrialNow,
  };
}

module.exports = {
  isFreeTrialPlan,
  computeTrialEligibility,
};
