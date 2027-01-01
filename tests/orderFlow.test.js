/**
 * End-to-end checks for the table flow: scan, verify, order, offer, deliver, pay, GST bill, reports.
 * Starts the real server against a throwaway database.
 *
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/kuchaur_test npm test
 *
 * The database is emptied first, so it only runs on a local address and a name ending in _test.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');

const BASE = process.env.MONGODB_TEST_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\w+_test$/.test(BASE)) {
  console.error('Set MONGODB_TEST_URI to a local database whose name ends in _test');
  process.exit(1);
}
const DB = BASE.replace(/\/(\w+)_test$/, '/$1_orders_test');
const PORT = 5087;
const ENV = {
  MONGODB_URI: DB, PORT: String(PORT), NODE_ENV: 'test', JWT_SECRET: 'test-secret', BILLING_JOBS: 'off', ORDER_JOBS: 'off', OTP_DEV_MODE: '',
  SMTP_HOST: '', SMTP_EMAIL: '', SMTP_PASSWORD: '', WHATSAPP_ACCESS_TOKEN: '', CLOUDINARY_CLOUD_NAME: '',
};
Object.assign(process.env, ENV);

const { generateAccessToken } = require('../utils/generateToken');
const { signDinerToken } = require('../utils/dinerToken');
const { dayKey, weekday, addDays, financialYear } = require('../utils/istTime');
const { computeBill, isGstin } = require('../services/tableBill');
const { closeEmptySessions, ensureOneOpenSession } = require('../jobs/orderJobs');
const Models = Object.fromEntries(['User', 'Restaurant', 'Table', 'MenuItem', 'Combo', 'Offer', 'Session', 'Order', 'Staff', 'Customer', 'Package'].map((m) => [m, require(`../models/${m}`)]));
const { User, Restaurant, Table, MenuItem, Combo, Offer, Session, Order, Staff, Customer, Package } = Models;

const GSTIN = '27AAPFU0939F1ZV';
let server;
let R; // the restaurant under test
let other;
let tableNo = 0;

async function api(method, url, { token, diner, body } = {}) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(diner ? { 'X-Diner-Token': signDinerToken(diner) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const owner = (method, url, body) => api(method, url, { token: R.token, body });

async function makeRestaurant(slug, gstSettings) {
  const pkg = await Package.findOne().sort({ createdAt: -1 });
  const r = await Restaurant.create({
    name: slug, admin: { name: 'Owner', email: `${slug}@x.test`, phone: '9876543210' }, address: { city: 'Nashik', state: 'Maharashtra' },
    website: { subdomain: slug, status: 'published' }, status: 'active', gstSettings,
    subscription: { packageId: pkg._id, packageName: pkg.name, status: 'active', startDate: addDays(new Date(), -1), endDate: addDays(new Date(), 60),
      terms: { features: ['live_orders', 'table_sessions', 'offers_promos', 'digital_menu', 'qr_menu'], maxTables: 100 } },
  });
  const u = await User.create({ name: 'Owner', email: `${slug}@x.test`, password: 'x', role: 'restaurant_admin', restaurantId: r._id, status: 'active' });
  return { id: r._id, slug, token: generateAccessToken(u._id, u.role, r._id) };
}
async function staffToken(roleId, permissions, status = 'active') {
  const email = `${roleId}${Math.random().toString(36).slice(2, 7)}@x.test`;
  await Staff.create({ restaurantId: R.id, name: roleId, email, roleId, permissions, status });
  const u = await User.create({ name: roleId, email, password: 'x', role: 'restaurant_admin', restaurantId: R.id, status: 'active' });
  return { token: generateAccessToken(u._id, u.role, R.id), email };
}
const newTable = async () => Table.create({ restaurantId: R.id, tableNo: `T${(tableNo += 1)}`, status: 'active' });
const newPhone = (() => { let n = 9000000000; return () => String((n += 1)); })();
const place = (table, items, { diner, ...body } = {}) => api('POST', '/orders/public/place-order', { diner, body: { subdomain: R.slug, tableId: String(table._id), items, ...body } });
const line = (doc, quantity = 1, extra = {}) => ({ id: String(doc._id), title: doc.name, price: doc.price, quantity, ...extra });
const pay = (session, body = {}, token = R.token) => api('POST', `/orders/sessions/${session._id}/pay`, { token, body: { paymentMethod: 'cash', markDelivered: true, ...body } });
let M = {};

test.before(async () => {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(Models).map((m) => m.init()));
  server = spawn(process.execPath, [path.join(__dirname, '../index.js')], { env: { ...process.env, ...ENV }, stdio: ['ignore', 'ignore', 'pipe'] });
  server.stderr.on('data', (d) => process.env.SHOW_LOGS && process.stderr.write(d));
  for (let i = 0; i < 80; i += 1) {
    if (await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok).catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await Package.create({ name: 'Test plan', features: ['live_orders'], pricing: [] }).catch(async () => Package.collection.insertOne({ name: 'Test plan', features: ['live_orders'], createdAt: new Date() }));
  R = await makeRestaurant('spice', { enabled: true, percentage: 5, gstNumber: GSTIN, chargeType: 'exclusive' });
  other = await makeRestaurant('rival', { enabled: false });
  const item = (name, price, extra = {}) => MenuItem.create({ restaurantId: R.id, name, price, status: 'available', ...extra });
  M = {
    paneer: await item('Paneer Tikka', 200),
    naan: await item('Naan', 33),
    soup: await item('Soup', 90, { status: 'unavailable' }),
    biryani: await item('Biryani', 150, { hasVariants: true, variants: [{ name: 'Half', price: 150, isDefault: true }, { name: 'Full', price: 280 }] }),
    combo: await Combo.create({ restaurantId: R.id, name: 'Family Combo', price: 500, status: 'available' }),
    foreign: await MenuItem.create({ restaurantId: other.id, name: 'Foreign', price: 1, status: 'available' }),
  };
});
test.after(async () => {
  server?.kill();
  await mongoose.disconnect();
});

test('bill arithmetic: discount first, equal halves, one round off', () => {
  const g = { enabled: true, percentage: 5, gstNumber: GSTIN };
  assert.deepEqual(computeBill({ subtotal: 333, discount: 33.3, gstSettings: g }), { subtotal: 333, discount: 33.3, taxableValue: 299.7, rate: 5, chargeType: 'exclusive', cgst: 7.49, sgst: 7.49, gst: 14.98, roundOff: 0.32, total: 315 });
  const inc = computeBill({ subtotal: 105, gstSettings: { ...g, chargeType: 'inclusive' } });
  assert.deepEqual([inc.taxableValue, inc.cgst, inc.sgst, inc.total], [100, 2.5, 2.5, 105]);
  assert.equal(computeBill({ subtotal: 100, gstSettings: { ...g, scheme: 'composition' } }).gst, 0);
  assert.ok(isGstin(GSTIN) && !isGstin('27AAPFU0939F1Z'));
  assert.equal(financialYear('2026-03-31T18:29:00Z'), '25-26');
  assert.equal(financialYear('2026-03-31T18:31:00Z'), '26-27');
});

test('OTP: only the sent code works, and it returns a proof token', async () => {
  const mobile = newPhone();
  const sent = await api('POST', '/otp/send', { body: { mobile } });
  assert.equal(sent.status, 200);
  assert.equal((await api('POST', '/otp/verify', { body: { mobile, code: '123456' } })).status, sent.devCode === '123456' ? 200 : 400);
  const ok = await api('POST', '/otp/verify', { body: { mobile, code: sent.devCode } });
  assert.ok(ok.token);
});

test('first order needs a verified number; typing one is not enough', async () => {
  const table = await newTable();
  const phone = newPhone();
  await Customer.create({ restaurantId: other.id, mobile: phone, isVerified: true });
  const refused = await place(table, [line(M.paneer)], { mobile: phone });
  assert.deepEqual([refused.status, refused.errorType], [403, 'MOBILE_NOT_VERIFIED']);
  assert.equal(await Session.countDocuments({ tableId: table._id }), 0, 'a refused order opens no table');

  const ok = await place(table, [line(M.paneer)], { diner: phone });
  assert.equal(ok.status, 201, ok.message);
  // A friend at the table orders without an OTP, and the owner's number stays.
  const friend = await place(table, [line(M.naan, 2)], { mobile: '9999999999' });
  assert.equal(friend.status, 201);
  const friend2 = await place(table, [line(M.naan)], { diner: newPhone() });
  assert.equal(friend2.status, 201);
  const session = await Session.findOne({ tableId: table._id });
  assert.equal(session.customerMobile, phone);
  assert.equal(session.orderIds.length, 3);
  assert.equal(session.subtotal, 299);

  const seen = await api('GET', `/orders/public/session/${R.slug}/${table._id}`);
  assert.ok(!JSON.stringify(seen).includes(phone), 'no full number in the public reply');
  assert.ok(!JSON.stringify(friend).includes(phone));
  assert.equal(seen.data.session.hasVerifiedOwner, true);
  const verify = await api('GET', `/restaurants/verify-table/${R.slug}/${table._id}?customerMobile=${phone}`);
  assert.equal(verify.status, 200);
  assert.ok(!JSON.stringify(verify).includes(phone));
});

test('prices and dishes come from the menu', async () => {
  const table = await newTable();
  const diner = newPhone();
  const cheap = await place(table, [line(M.paneer, 1, { price: 1 })], { diner });
  assert.deepEqual([cheap.status, cheap.errorType], [409, 'PRICE_CHANGED']);
  assert.equal((await place(table, [line(M.soup)], { diner })).errorType, 'ITEM_UNAVAILABLE');
  assert.equal((await place(table, [line(M.foreign)], { diner })).errorType, 'ITEM_UNAVAILABLE');
  assert.equal((await place(table, [line(M.paneer, 0)], { diner })).status, 400);
  assert.equal((await place(table, [line(M.paneer, 1.5)], { diner })).status, 400);
  assert.equal((await place(table, [line(M.paneer, 5000)], { diner })).status, 400);
  assert.equal((await place(table, [], { diner })).status, 400);
  const ok = await place(table, [line(M.biryani, 1, { variantName: 'Full', price: 280, title: 'Free food' }), line(M.combo)], { diner, discount: 700, appliedOffer: { name: 'x' } });
  assert.equal(ok.status, 201, ok.message);
  assert.deepEqual(ok.data.order.items.map((i) => [i.name, i.variantName, i.price]), [['Biryani', 'Full', 280], ['Family Combo', null, 500]]);
  assert.equal(ok.data.session.discount, 0);
  const manual = await owner('POST', '/orders/manual', { tableId: table._id, items: [{ menuItemId: M.paneer._id, quantity: 1, price: 5 }] });
  assert.equal(manual.status, 409);
  assert.equal((await owner('POST', '/orders/manual', { tableId: table._id, items: [{ menuItemId: M.combo._id, quantity: 1 }] })).status, 201);
});

test('many phones at once: one session, unique numbers, right total', async () => {
  await ensureOneOpenSession();
  const table = await newTable();
  const diners = Array.from({ length: 12 }, newPhone);
  const replies = await Promise.all(diners.map((diner) => place(table, [line(M.paneer)], { diner })));
  assert.deepEqual([...new Set(replies.map((r) => r.status))], [201], replies.find((r) => r.status !== 201)?.message);
  const sessions = await Session.find({ tableId: table._id });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subtotal, 2400);
  assert.equal(sessions[0].orderIds.length, 12);
  const numbers = (await Order.find({ restaurantId: R.id })).map((o) => o.orderNumber);
  assert.equal(new Set(numbers).size, numbers.length);
});

test('favourites and empty tables do not hold a session', async () => {
  const table = await newTable();
  const fav = await api('POST', '/orders/public/session/favorite', { body: { subdomain: R.slug, tableId: table._id, itemId: M.paneer._id } });
  assert.equal(fav.data.persisted, false);
  await api('POST', '/orders/public/session/sync-customer', { diner: newPhone(), body: { subdomain: R.slug, tableId: table._id } });
  assert.equal(await Session.countDocuments({ tableId: table._id }), 0);
  assert.equal((await api('POST', '/orders/public/session/sync-customer', { body: { subdomain: R.slug, tableId: table._id, mobile: '9000000001' } })).status, 403);

  const old = await Session.create({ restaurantId: R.id, tableId: table._id, startedAt: new Date(Date.now() - 31 * 60000) });
  const freshTable = await newTable();
  const fresh = await Session.create({ restaurantId: R.id, tableId: freshTable._id });
  await closeEmptySessions();
  assert.equal((await Session.findById(old._id)).status, 'completed');
  assert.equal((await Session.findById(fresh._id)).status, 'active');
  const ok = await place(freshTable, [line(M.naan)], { diner: newPhone(), favorites: [String(M.naan._id)] });
  assert.equal(ok.status, 201);
});

test('one check covers the table: orders and reviews need no second code', async () => {
  const table = await newTable();
  const owner1 = newPhone();
  const review = (body = {}, diner) => api('POST', '/reviews/public', { diner, body: { subdomain: R.slug, tableId: String(table._id), rating: 5, comment: 'Nice', ...body } });
  const refused = await review({ customerMobile: owner1 });
  assert.deepEqual([refused.status, refused.errorType], [403, 'MOBILE_NOT_VERIFIED'], 'typing a number is not enough');

  // Verifying for a review does not open a bill; verifying to order does.
  const sync = (body) => api('POST', '/orders/public/session/sync-customer', { diner: owner1, body: { subdomain: R.slug, tableId: String(table._id), ...body } });
  assert.equal((await sync({})).data.session, null);
  const opened = await sync({ openTable: true, name: 'Asha', offerChoice: { mode: 'removed' } });
  assert.equal(opened.data.session.hasVerifiedOwner, true);
  assert.equal(opened.data.session.offerMode, 'removed');

  const friend = await place(table, [line(M.naan)]);
  assert.equal(friend.status, 201, friend.message);
  const first = await Order.findOne({ tableId: table._id });
  assert.deepEqual([first.customer.mobile, first.customer.name], [owner1, 'Asha']);
  assert.equal((await Customer.findOne({ restaurantId: R.id, mobile: owner1 })).totalVisits, 1);

  const shared = await review({ customerName: 'Ravi' });
  assert.equal(shared.status, 201, shared.message);
  assert.equal((await Customer.findOne({ restaurantId: R.id, mobile: owner1 })).name, 'Asha', 'a friend does not rename the guest');
  assert.equal((await review()).data.customerName, 'Asha');
  const seen = await api('GET', `/reviews/public/${R.slug}?tableId=${table._id}`);
  assert.equal(seen.data.length, 2);
  assert.ok(!JSON.stringify([seen, shared]).includes(owner1), 'no number in public replies');
  assert.equal((await api('GET', `/reviews/public/${R.slug}?customerMobile=${owner1}`)).data.length, 0);
});

test('QR links: subdomain on localhost, path on free hosting', () => {
  const { restaurantUrl } = require('../utils/siteUrl');
  const saved = { ...process.env };
  const url = (env) => { Object.assign(process.env, { BASE_DOMAIN: '', FRONTEND_URL: '', ROUTING_MODE: '', NODE_ENV: 'production' }, env); return restaurantUrl('cafe', '/menu/1'); };
  assert.equal(url({ NODE_ENV: 'development' }), 'http://cafe.localhost:3000/menu/1');
  assert.equal(url({ BASE_DOMAIN: 'localhost:3000', ROUTING_MODE: 'path' }), 'http://cafe.localhost:3000/menu/1');
  assert.equal(url({ BASE_DOMAIN: '192.168.1.5:3000' }), 'http://192.168.1.5:3000/cafe/menu/1');
  assert.equal(url({ BASE_DOMAIN: 'https://my-site.netlify.app/' }), 'https://my-site.netlify.app/cafe/menu/1');
  assert.equal(url({ FRONTEND_URL: 'https://my-site.netlify.app' }), 'https://my-site.netlify.app/cafe/menu/1');
  assert.equal(url({ BASE_DOMAIN: 'kuchaur.com' }), 'https://cafe.kuchaur.com/menu/1');
  assert.equal(url({ BASE_DOMAIN: 'kuchaur.com', ROUTING_MODE: 'path' }), 'https://kuchaur.com/cafe/menu/1');
  Object.keys(process.env).forEach((k) => { if (!(k in saved)) delete process.env[k]; });
  Object.assign(process.env, saved);
});

test('moving a bill needs the verified owner; two bills of one guest join', async () => {
  const [a, b, c] = [await newTable(), await newTable(), await newTable()];
  const [guest, stranger] = [newPhone(), newPhone()];
  await place(a, [line(M.paneer)], { diner: guest });
  await place(b, [line(M.naan)], { diner: stranger });
  const move = (from, to, opts) => api('POST', '/orders/public/change-table', { ...opts, body: { subdomain: R.slug, fromTableId: from._id, toTableId: to._id, mobile: guest } });
  assert.equal((await move(a, c)).status, 403);
  assert.equal((await move(a, c, { diner: stranger })).status, 404);
  assert.equal((await move(a, b, { diner: guest })).status, 400);
  const free = await newTable();
  const moved = await move(a, free, { diner: guest });
  assert.equal(moved.status, 200, moved.message);
  assert.equal(await Order.countDocuments({ tableId: free._id }), 1);
  await place(a, [line(M.naan)], { diner: guest });
  const joined = await move(a, free, { diner: guest });
  assert.equal(joined.status, 200, joined.message);
  assert.equal(joined.data.session.subtotal, 233);
  assert.equal(joined.data.orders.length, 2);
  assert.equal(await Session.countDocuments({ tableId: { $in: [a._id, free._id] }, status: 'active' }), 1);
});

test('one offer per table bill, best one, follows the table total', async () => {
  const days = { startDate: addDays(new Date(), -2), endDate: new Date() }; // the last day still counts
  const make = (body) => owner('POST', '/offers', { validity: days, ...body });
  const ten = (await make({ name: 'Ten off', type: 'order_value', benefit: { type: 'percentage', value: 10 }, minimumOrderAmount: 400 })).data;
  const flat = (await make({ name: 'Flat 30', type: 'order_value', benefit: { type: 'flat', value: 30 }, minimumOrderAmount: 100 })).data;
  const today = await make({ name: 'Today naan', type: 'low_traffic', promotionMode: 'menu_item', dayType: 'specific_date', specificDate: dayKey(), menuItemId: M.naan._id, menuItemName: 'Naan', benefit: { type: 'percentage', value: 50 } });
  assert.equal(today.status, 201, today.message);
  assert.equal(today.data.specificDate, dayKey());
  await make({ name: 'Wrong day', type: 'low_traffic', promotionMode: 'order_value', dayType: 'day_of_week', dayOfWeek: weekday(addDays(new Date(), 1)), minimumOrderAmount: 1, benefit: { type: 'percentage', value: 90 } });
  await make({ name: 'Come back', type: 'repeat_order', previousOrderAmount: 100, repeatWithinDays: 30, benefit: { type: 'percentage', value: 80 } });

  const table = await newTable();
  const diner = newPhone();
  const first = await place(table, [line(M.paneer)], { diner });
  assert.deepEqual([first.data.session.appliedOffer.name, first.data.session.discount], ['Flat 30', 30]);
  // Second order brings the table over 400, so 10% now beats 30 flat. Still one offer.
  const second = await place(table, [line(M.paneer)], {});
  assert.deepEqual([second.data.session.appliedOffer.name, second.data.session.discount], ['Ten off', 40]);
  assert.deepEqual([second.data.session.gst, second.data.session.total], [18, 378]);

  const check = await api('POST', '/public/offers/check-eligibility', { body: { restaurantId: R.slug, tableId: table._id, items: [line(M.naan, 4)] } });
  const byName = Object.fromEntries(check.data.map((o) => [o.name, o]));
  assert.equal(byName['Today naan'].potentialDiscount, 66);
  assert.ok(byName['Today naan'].isBestOffer && !byName['Come back'].isEligible && !byName['Wrong day'].isEligible);
  assert.equal(check.preview.subtotal, 532);

  const choose = (body) => api('POST', '/orders/public/session/offer', { body: { subdomain: R.slug, tableId: table._id, ...body } });
  assert.equal((await choose({ mode: 'removed' })).data.session.discount, 0);
  const third = await place(table, [line(M.naan)], {});
  assert.equal(third.data.session.discount, 0, 'a removed offer stays removed');
  assert.equal((await choose({ mode: 'manual', offerId: flat._id })).data.session.discount, 30);
  assert.equal((await choose({ mode: 'auto' })).data.session.discount, 43.3);

  const session = await Session.findOne({ tableId: table._id });
  assert.equal((await Offer.findById(ten._id)).performance.timesAvailed, 0, 'not counted before payment');
  const paid = await pay(session);
  assert.equal(paid.status, 200, paid.message);
  const used = (await Offer.findById(ten._id)).performance;
  assert.deepEqual([used.timesAvailed, used.totalDiscountGiven], [1, 43.3]);

  // The same guest comes back: the earlier paid bill unlocks the repeat offer.
  const again = await place(await newTable(), [line(M.paneer)], { diner });
  assert.deepEqual([again.data.session.appliedOffer.name, again.data.session.discount], ['Come back', 160]);
  await Offer.updateMany({}, { status: 'inactive' });
});

test('cancelling lowers the bill; a new order clears the bill request', async () => {
  const table = await newTable();
  const { data } = await place(table, [line(M.paneer, 2), line(M.naan, 1)], { diner: newPhone() });
  const asked = await api('POST', '/orders/public/request-waiter', { body: { subdomain: R.slug, tableId: table._id, serviceType: 'Request Bill & Pay' } });
  assert.equal(asked.status, 200, asked.message);
  assert.equal((await Session.findById(data.session._id)).billRequested, true);
  assert.equal((await api('POST', '/orders/public/request-waiter', { body: { subdomain: R.slug, tableId: table._id, serviceType: 'Water' } })).status, 403);
  await place(table, [line(M.naan)], {});
  assert.equal((await Session.findById(data.session._id)).billRequested, false);

  const item = data.order.items[0];
  const cancelled = await owner('POST', `/orders/${data.order._id}/cancel`, { selections: [{ itemId: item._id, quantity: 1 }], reason: 'delay' });
  assert.equal(cancelled.data.cancellations[0].items[0].name, 'Paneer Tikka');
  assert.equal((await Session.findById(data.session._id)).subtotal, 266);
});

test('payment: undelivered food, changed bill, split, bill number, double tap', async () => {
  const table = await newTable();
  const { data } = await place(table, [line(M.biryani), line(M.biryani, 1, { variantName: 'Full', price: 280 })], { diner: newPhone() });
  const id = data.session;
  const early = await pay(id, { markDelivered: false });
  assert.deepEqual([early.status, early.reason], [400, 'unresolved']);
  assert.equal((await pay(id, { markDelivered: undefined, force: true })).status, 400);
  const stale = await pay(id, { expectedTotal: 1 });
  assert.deepEqual([stale.status, stale.reason, stale.data.total], [409, 'bill_changed', 452]);
  assert.equal((await pay(id, { discount: 9999 })).status, 400);
  assert.equal((await pay(id, { payments: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 100 }] })).status, 400);
  assert.equal((await Session.findById(id._id)).status, 'active', 'a refused payment changes nothing');

  const body = { expectedTotal: 452, payments: [{ method: 'cash', amount: 200 }, { method: 'upi', amount: 252, ref: 'UTR1' }] };
  const [one, two] = await Promise.all([pay(id, body), pay(id, body)]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  const s = (one.status === 200 ? one : two).data;
  assert.equal(s.paymentMethod, 'split');
  assert.equal(s.bill.title, 'Tax Invoice');
  assert.match(s.billNumber, /^\d\d-\d\d\/\d{5}$/);
  assert.ok(s.billNumber.length <= 16);
  assert.deepEqual(s.bill.lines.map((l) => [l.variantName, l.amount]), [['Half', 150], ['Full', 280]]);
  assert.deepEqual([s.bill.taxableValue, s.bill.cgst, s.bill.sgst, s.bill.roundOff, s.bill.total], [430, 10.75, 10.75, 0.5, 452]);
  assert.equal(s.bill.seller.gstin, GSTIN);
  assert.equal((await owner('PUT', `/orders/${data.order._id}/status`, { status: 'pending' })).status, 409);

  // Numbers follow each other without a gap, even for tables paid at the same moment.
  const sessions = [];
  for (let i = 0; i < 6; i += 1) sessions.push((await place(await newTable(), [line(M.naan)], { diner: newPhone() })).data.session);
  const paid = await Promise.all(sessions.map((x) => pay(x)));
  assert.deepEqual([...new Set(paid.map((p) => p.status))], [200], paid.find((p) => p.status !== 200)?.message);
  const all = (await Session.find({ restaurantId: R.id, billNumber: { $ne: null } })).map((x) => Number(x.billNumber.split('/')[1])).sort((a, b) => a - b);
  assert.deepEqual(all, all.map((_, i) => i + 1));
});

test('an order that lands during payment is never lost', async () => {
  for (let i = 0; i < 5; i += 1) {
    const table = await newTable();
    const { data } = await place(table, [line(M.paneer)], { diner: newPhone() });
    const [paid, late] = await Promise.all([pay(data.session, { expectedTotal: 210 }), place(table, [line(M.naan)], { diner: newPhone() })]);
    const s = await Session.findById(data.session._id);
    const billed = await Order.find({ sessionId: s._id });
    if (paid.status === 200) assert.equal(s.bill.subtotal, billed.reduce((t, o) => t + o.subtotal, 0));
    else assert.equal(paid.reason, 'bill_changed');
    assert.equal(late.status, 201, late.message);
  }
});

test('closing without payment, refund and payment correction', async () => {
  const cashier = (await staffToken('cashier', ['orders_view', 'table_sessions', 'billing_settle', 'gst_reports'])).token;
  const table = await newTable();
  const { data } = await place(table, [line(M.paneer)], { diner: newPhone() });
  await owner('POST', `/orders/sessions/${data.session._id}/serve-all`);
  const end = (token, body) => api('POST', `/orders/sessions/${data.session._id}/end`, { token, body: body || {} });
  assert.equal((await end(cashier, { reason: 'ran away' })).status, 403);
  assert.equal((await end(R.token)).status, 400);
  const closed = await end(R.token, { reason: 'Guest left' });
  assert.deepEqual([closed.data.paymentStatus, closed.data.paidAt, closed.data.billNumber], ['unpaid', null, null]);

  const t2 = await place(await newTable(), [line(M.paneer)], { diner: newPhone() });
  const paid = (await pay(t2.data.session, {}, cashier)).data;
  const fix = await api('PUT', `/orders/sessions/${paid._id}/payment-method`, { token: cashier, body: { paymentMethod: 'upi', reason: 'Paid by UPI' } });
  assert.deepEqual([fix.data.paymentMethod, fix.data.billLog.length, fix.data.billNumber], ['upi', 1, paid.billNumber]);
  const refund = (token, body) => api('POST', `/orders/sessions/${paid._id}/refund`, { token, body: { method: 'upi', reason: 'Cold food', ...body } });
  assert.equal((await refund(cashier, { amount: 10 })).status, 403);
  assert.equal((await refund(R.token, { amount: 9999 })).status, 400);
  const back = await refund(R.token, { amount: 105 });
  assert.equal(back.status, 200, back.message);
  const row = back.data.payments.find((p) => p.kind === 'refund');
  assert.deepEqual([row.gst, back.data.total, row.creditNote.length <= 16], [5, 210, true]);
  assert.equal((await refund(R.token, { amount: 106 })).status, 400);
});

test('staff permissions are checked on the server', async () => {
  const kitchen = (await staffToken('kitchen', ['orders_view', 'orders_manage'])).token;
  const waiter = (await staffToken('waiter', ['orders_view', 'table_sessions'])).token;
  const paused = (await staffToken('cashier', ['billing_settle'], 'inactive')).token;
  const removed = await staffToken('manager', ['billing_settle']);
  await Staff.deleteOne({ email: removed.email });
  const table = await newTable();
  const { data } = await place(table, [line(M.paneer)], { diner: newPhone() });
  for (const token of [kitchen, waiter, paused, removed.token]) assert.equal((await pay(data.session, {}, token)).status, 403);
  assert.equal((await api('PUT', `/orders/${data.order._id}/status`, { token: kitchen, body: { status: 'processing' } })).status, 200);
  assert.equal((await api('POST', `/orders/${data.order._id}/cancel`, { token: waiter, body: { reason: 'delay' } })).status, 403);
  assert.equal((await api('POST', '/offers', { token: waiter, body: {} })).status, 403);
  assert.equal((await api('PUT', '/restaurant/profile', { token: waiter, body: { gstSettings: { enabled: false } } })).status, 403);

  // Another restaurant cannot touch this one's tables, orders or bills.
  assert.equal((await api('DELETE', `/restaurant/tables/${table._id}`, { token: other.token })).status, 404);
  assert.equal((await api('PUT', `/restaurant/tables/${table._id}`, { token: other.token, body: { capacity: 9 } })).status, 404);
  assert.equal((await pay(data.session, {}, other.token)).status, 404);
  assert.equal((await owner('DELETE', `/restaurant/tables/${table._id}`)).status, 409);
});

test('GST settings: valid GSTIN and rate, composition gives a bill of supply', async () => {
  const save = (gstSettings) => owner('PUT', '/restaurant/profile', { gstSettings });
  assert.equal((await save({ enabled: true, gstNumber: 'ABC' })).status, 400);
  assert.equal((await save({ enabled: true, gstNumber: '' })).status, 400);
  assert.equal((await save({ enabled: true, percentage: 12 })).status, 400);
  assert.equal((await save({ enabled: true, scheme: 'composition' })).status, 200);
  const { data } = await place(await newTable(), [line(M.paneer)], { diner: newPhone() });
  const { bill } = (await pay(data.session)).data;
  assert.deepEqual([bill.title, bill.gst, bill.total], ['Bill of Supply', 0, 200]);
  assert.match(bill.note, /not eligible to collect tax/);
  assert.equal((await save({ enabled: true, scheme: 'regular', percentage: 5 })).status, 200);
});

test('location check: far away and broken checks are refused', async () => {
  const WebsiteSection = require('../models/WebsiteSection');
  await WebsiteSection.collection.insertOne({ restaurantId: R.id, sectionId: 'map', content: { location: { latitude: 20, longitude: 73.8 } } });
  await Restaurant.collection.updateOne({ _id: R.id }, { $set: { 'portalSettings.operations.geofencing': { enabled: true, radiusMeters: 100 } } });
  const table = await newTable();
  const diner = newPhone();
  assert.equal((await place(table, [line(M.naan)], { diner })).errorType, 'LOCATION_REQUIRED');
  assert.equal((await place(table, [line(M.naan)], { diner, customerLatitude: 21, customerLongitude: 73.8 })).errorType, 'OUT_OF_RANGE');
  assert.equal((await place(table, [line(M.naan)], { diner, customerLatitude: 20.0002, customerLongitude: 73.8 })).status, 201);
  await Restaurant.collection.updateOne({ _id: R.id }, { $set: { 'portalSettings.operations.geofencing.enabled': false } });
});

test('reports count paid bills on the Indian day, minus refunds', async () => {
  const shop = await makeRestaurant('reports', { enabled: false });
  const table = await Table.create({ restaurantId: shop.id, tableNo: 'A1' });
  const base = { restaurantId: shop.id, tableId: table._id, status: 'completed' };
  const midnight = new Date(`${dayKey()}T00:05:00+05:30`);
  await Session.create([
    { ...base, paymentStatus: 'successful', total: 300, gst: 10, paidAt: midnight, paymentMethod: 'split', payments: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 200 }, { kind: 'refund', method: 'cash', amount: 50, at: new Date() }] },
    { ...base, paymentStatus: 'successful', total: 500, paidAt: addDays(midnight, -1), paymentMethod: 'card' },
    { ...base, paymentStatus: 'unpaid', total: 70, closedAt: new Date() },
    { ...base, tableId: (await Table.create({ restaurantId: shop.id, tableNo: 'A2' }))._id, status: 'active', paymentStatus: 'pending', total: 999 },
  ]);
  const { data } = await api('GET', '/restaurant/analytics', { token: shop.token });
  assert.deepEqual([data.kpi.todayRevenue, data.kpi.yesterdayRevenue, data.kpi.allTimeRevenue, data.kpi.unpaidClosedTotal], [250, 500, 750, 70]);
  assert.deepEqual(data.paymentModesBreakdown.map((p) => [p.method, p.amount]), [['Cash', 50], ['UPI', 200], ['Card', 500]]);
  assert.equal(data.salesTrends.at(-1).revenue, 250);
});
