const Module = require('../models/Module');

/**
 * The switchable parts of the restaurant admin app. A module exists here because the app has
 * code behind it, so modules are listed in code and only their labels and switches are edited
 * by the super admin. `base` modules are the everyday tools a restaurant without a plan keeps
 * until "stop service after expiry" is turned on.
 */
const MODULES = [
  { key: 'qr_menu', name: 'Digital QR menu', group: 'Ordering and tables', base: true, description: 'Menu, categories, items and combos that diners open from the table QR' },
  { key: 'table_sessions', name: 'Tables and floor map', group: 'Ordering and tables', base: true, description: 'Tables, QR codes, live table status and bill totals' },
  { key: 'live_orders', name: 'Orders and POS', group: 'Ordering and tables', base: true, needs: ['qr_menu'], description: 'Live kitchen orders, manual orders and bill settlement' },
  { key: 'waiter_request', name: 'Call waiter', group: 'Ordering and tables', base: true, needs: ['table_sessions'], description: 'Diners call a waiter or ask for the bill from their phone' },
  { key: 'sharp_download', name: 'Print-quality QR downloads', group: 'Ordering and tables', base: true, description: 'High resolution PNG and ZIP downloads of table QR codes' },
  { key: 'designer_qr', name: 'Designer QR standees', group: 'Ordering and tables', needs: ['table_sessions'], description: 'Branded QR templates for table standees' },
  { key: 'website', name: 'Restaurant website', group: 'Growth and marketing', base: true, description: 'Public restaurant website with its own address' },
  { key: 'offers_promos', name: 'Offers and promo codes', group: 'Growth and marketing', needs: ['qr_menu'], description: 'Discounts, coupon codes and offer banners' },
  { key: 'social_campaign', name: 'Instagram follow campaign', group: 'Growth and marketing', description: 'Discount for diners who follow the restaurant on Instagram' },
  { key: 'google_review', name: 'Reviews', group: 'Growth and marketing', description: 'Diner reviews and Google review prompts' },
  { key: 'wifi_sharing', name: 'Guest Wi-Fi sharing', group: 'Guest experience', description: 'Diners join the guest Wi-Fi from the menu' },
  { key: 'table_games', name: 'Table games', group: 'Guest experience', description: 'Trivia, dare wheel and tic-tac-toe while diners wait' },
  { key: 'multi_staff', name: 'Staff accounts', group: 'Management', description: 'Staff logins with roles and permissions' },
  { key: 'gst_reports', name: 'GST and sales exports', group: 'Management', needs: ['live_orders'], description: 'Tax settings and downloadable order reports' },
];

const MODULE_KEYS = MODULES.map((m) => m.key);
const byKey = Object.fromEntries(MODULES.map((m) => [m.key, m]));

let synced = false;

/** Adds modules that are missing. Never overwrites a label or switch the super admin changed. */
async function ensureModulesSynced() {
  if (synced) return;
  await Module.bulkWrite(
    MODULES.map(({ key, needs, base, ...m }, sort) => ({
      updateOne: { filter: { key }, update: { $setOnInsert: { key, ...m, sort, maintenance: false, maintenanceNote: '' } }, upsert: true },
    })),
    { ordered: false }
  );
  synced = true;
}

/** Modules in `keys` whose requirements are not in `keys`. Returns readable messages. */
function missingNeeds(keys) {
  const have = new Set(keys);
  return MODULES.filter((m) => have.has(m.key)).flatMap((m) =>
    (m.needs || []).filter((n) => !have.has(n)).map((n) => `${m.name} needs ${byKey[n].name}`)
  );
}

module.exports = { MODULES, MODULE_KEYS, byKey, ensureModulesSynced, missingNeeds };
