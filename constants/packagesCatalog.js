const Package = require('../models/Package');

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

/**
 * Ensures the 4 static packages in MongoDB reflect the current canonical modules
 * and 3/6/12-month billing durations without overwriting admin status toggles once synced.
 */
async function ensurePackagesSynced(force = false) {
  if (syncPromise && !force) return syncPromise;

  syncPromise = (async () => {
    try {
      const existing = await Package.find({});
      const staticNames = new Set(STATIC_PACKAGES.map((p) => p.name));

      // Check if migration/sync is needed (missing static plans, legacy monthly/yearly tiers, or hidden biz_growth)
      const needsSync =
        force ||
        STATIC_PACKAGES.some((sp) => {
          const match = existing.find((e) => e.name === sp.name);
          if (!match) return true;
          const hasLegacyPricing = (match.pricing || []).some(
            (tier) => tier.duration === 'monthly' || tier.duration === 'yearly'
          );
          const hasBizGrowth = (match.features || []).some((f) =>
            String(f).toLowerCase().includes('biz')
          );
          const missingExpectedTiers =
            sp.price > 0 &&
            (!match.pricing ||
              !match.pricing.some((t) => t.duration === '3_months') ||
              !match.pricing.some((t) => t.duration === '6_months') ||
              !match.pricing.some((t) => t.duration === '12_months'));
          return hasLegacyPricing || hasBizGrowth || missingExpectedTiers;
        });

      if (!needsSync) return;

      for (const pkgDef of STATIC_PACKAGES) {
        const existingDoc = existing.find((e) => e.name === pkgDef.name);
        if (existingDoc) {
          existingDoc.description = pkgDef.description;
          existingDoc.maxTables = pkgDef.maxTables;
          existingDoc.features = pkgDef.features;
          existingDoc.pricing = pkgDef.pricing;
          existingDoc.price = pkgDef.price;
          await existingDoc.save();
        } else {
          await Package.create(pkgDef);
        }
      }

      // Deactivate any obsolete non-catalog packages so the 4 static packages remain canonical
      for (const doc of existing) {
        if (!staticNames.has(doc.name) && doc.status !== 'inactive') {
          doc.status = 'inactive';
          await doc.save();
        }
      }
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

module.exports = {
  TRIAL_DURATION,
  BILLING_DURATIONS,
  STATIC_PACKAGES,
  ensurePackagesSynced,
};
