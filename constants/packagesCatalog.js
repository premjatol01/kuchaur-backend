const Package = require('../models/Package');
const { MODULE_KEYS } = require('./modulesCatalog');

const TRIAL_DURATION = {
  key: 'free_trial',
  durationDays: 30,
  label: '1 Month Free Trial (30 Days)',
  shortLabel: 'Trial',
};

const BILLING_DURATIONS = [
  {
    key: '3_months',
    durationDays: 90,
    label: '3 Months (90 Days)',
    shortLabel: '3 Mos',
  },
  {
    key: '6_months',
    durationDays: 180,
    label: '6 Months (180 Days)',
    shortLabel: '6 Mos',
  },
  {
    key: '12_months',
    durationDays: 365,
    label: '12 Months (1 Year)',
    shortLabel: '1 Yr',
    badge: 'Best Value',
  },
];

const STATIC_PACKAGES = [
  {
    name: '1 Month Free Trial',
    description:
      'Full-access 30-day risk-free trial for new restaurants with complete QR ordering, website, games, and marketing features',
    maxTables: 15,
    price: 0,
    status: 'active',
    features: [...MODULE_KEYS],
    isTrial: true,
    pricing: [
      {
        duration: 'free_trial',
        durationDays: 30,
        durationDisplay: '1 Month Free Trial (30 Days)',
        price: 0,
        isPopular: true,
      },
    ],
  },
  {
    name: 'Starter Plan',
    isTrial: false,
    description:
      'Essential table QR ordering, live kitchen display, POS bill settlement, and restaurant website for cafes & QSRs',
    maxTables: 10,
    price: 1497,
    status: 'active',
    features: [
      'qr_menu',
      'sharp_download',
      'table_sessions',
      'waiter_request',
      'live_orders',
      'website',
    ],
    pricing: [
      {
        duration: '3_months',
        durationDays: 90,
        durationDisplay: '3 Months (90 Days)',
        price: 1497,
        isPopular: false,
      },
      {
        duration: '6_months',
        durationDays: 180,
        durationDisplay: '6 Months (180 Days)',
        price: 2699,
        isPopular: false,
      },
      {
        duration: '12_months',
        durationDays: 365,
        durationDisplay: '12 Months (1 Year)',
        price: 4999,
        isPopular: true,
      },
    ],
  },
  {
    name: 'Pro Growth Plan',
    isTrial: false,
    description:
      'Complete dine-in ordering, designer QR standees, table games, promo codes, social campaigns & Google review growth tools',
    maxTables: 35,
    price: 4497,
    status: 'active',
    features: [
      'qr_menu',
      'sharp_download',
      'table_sessions',
      'waiter_request',
      'live_orders',
      'website',
      'designer_qr',
      'table_games',
      'offers_promos',
      'social_campaign',
      'wifi_sharing',
      'google_review',
    ],
    pricing: [
      {
        duration: '3_months',
        durationDays: 90,
        durationDisplay: '3 Months (90 Days)',
        price: 4497,
        isPopular: false,
      },
      {
        duration: '6_months',
        durationDays: 180,
        durationDisplay: '6 Months (180 Days)',
        price: 8099,
        isPopular: false,
      },
      {
        duration: '12_months',
        durationDays: 365,
        durationDisplay: '12 Months (1 Year)',
        price: 14990,
        isPopular: true,
      },
    ],
  },
  {
    name: 'Enterprise Plan',
    isTrial: false,
    description:
      'Full platform suite with multi-staff RBAC roles, GST tax billing & export reports for high-volume venues and chains',
    maxTables: 100,
    price: 10497,
    status: 'active',
    features: [
      'qr_menu',
      'sharp_download',
      'table_sessions',
      'waiter_request',
      'live_orders',
      'website',
      'designer_qr',
      'table_games',
      'offers_promos',
      'social_campaign',
      'wifi_sharing',
      'google_review',
      'multi_staff',
      'gst_reports',
    ],
    pricing: [
      {
        duration: '3_months',
        durationDays: 90,
        durationDisplay: '3 Months (90 Days)',
        price: 10497,
        isPopular: false,
      },
      {
        duration: '6_months',
        durationDays: 180,
        durationDisplay: '6 Months (180 Days)',
        price: 18899,
        isPopular: false,
      },
      {
        duration: '12_months',
        durationDays: 365,
        durationDisplay: '12 Months (1 Year)',
        price: 34990,
        isPopular: true,
      },
    ],
  },
];

let syncPromise = null;
let synced = false;

/**
 * Adds the starter plans to an empty database and marks older trial plans once.
 * Never rewrites or switches off a plan the super admin has saved.
 */
async function ensurePackagesSynced() {
  if (synced) return;
  if (!syncPromise) {
    syncPromise = (async () => {
      if ((await Package.countDocuments()) === 0) {
        await Package.insertMany(STATIC_PACKAGES);
      } else {
        // Trials used to unlock everything because of their name. Now the plan's own module list
        // decides, so give older trial plans the full list to keep them working as before.
        await Package.updateMany(
          { isTrial: { $exists: false }, price: 0, name: /trial/i },
          { $set: { isTrial: true }, $addToSet: { features: { $each: MODULE_KEYS } } }
        );
        await Package.updateMany({ isTrial: { $exists: false } }, { $set: { isTrial: false } });
      }
      synced = true;
    })().finally(() => {
      syncPromise = null;
    });
  }
  return syncPromise;
}

module.exports = {
  TRIAL_DURATION,
  BILLING_DURATIONS,
  STATIC_PACKAGES,
  ensurePackagesSynced,
};
