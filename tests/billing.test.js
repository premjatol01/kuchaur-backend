/**
 * End-to-end checks for plans, modules and billing. Starts the real server against a throwaway
 * database and a stand-in for Razorpay.
 *
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/kuchaur_test npm test
 *
 * The database is emptied first, so it only runs on a local address and a name ending in _test.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');

const DB = process.env.MONGODB_TEST_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\w+_test$/.test(DB)) {
  console.error('Set MONGODB_TEST_URI to a local database whose name ends in _test');
  process.exit(1);
}
const PORT = 5077;
const PAY_PORT = 5078;
const ENV = {
  MONGODB_URI: DB, PORT: String(PORT), NODE_ENV: 'test', JWT_SECRET: 'test-secret', BILLING_JOBS: 'off',
  RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'y', RAZORPAY_WEBHOOK_SECRET: 'hook',
  RAZORPAY_API_URL: `http://127.0.0.1:${PAY_PORT}`, RESTAURANT_ADMIN_URL: 'https://admin.example',
  SMTP_HOST: '', SMTP_EMAIL: '', SMTP_PASSWORD: '', WHATSAPP_ACCESS_TOKEN: '', CLOUDINARY_CLOUD_NAME: '',
};
Object.assign(process.env, ENV);

const { generateAccessToken } = require('../utils/generateToken');
const User = require('../models/User');
const Restaurant = require('../models/Restaurant');
const Package = require('../models/Package');
const Subscription = require('../models/Subscription');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Table = require('../models/Table');
const RenewalRequest = require('../models/RenewalRequest');
const { runBillingJobs } = require('../jobs/billingJobs');

const DAY = 24 * 60 * 60 * 1000;
const days = (n) => new Date(Date.now() + n * DAY);
const near = (a, b, slack = DAY) => Math.abs(new Date(a) - new Date(b)) < slack;
const links = {};
let server;
let payServer;
let superToken;
let P = {};

async function api(method, url, { token, body, headers } = {}) {
  const form = body instanceof FormData;
  const res = await fetch(`http://127.0.0.1:${PORT}/api${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const admin = (method, url, body) => api(method, url, { token: superToken, body });

let n = 0;
async function makeRestaurant(subscription, extra = {}) {
  n += 1;
  const r = await Restaurant.create({
    name: `Cafe ${n}`, admin: { name: `Owner ${n}`, email: `o${n}@x.test`, phone: `98765432${String(n).padStart(2, '0')}` },
    address: { city: 'Nashik', state: 'Maharashtra' }, website: { subdomain: `cafe${n}`, status: 'published' }, status: 'active', ...(subscription ? { subscription } : {}), ...extra,
  });
  const u = await User.create({ name: `Owner ${n}`, email: `o${n}@x.test`, password: 'x', role: 'restaurant_admin', restaurantId: r._id, status: 'active' });
  return { id: String(r._id), slug: `cafe${n}`, token: generateAccessToken(u._id, u.role, r._id) };
}
const onPlan = (pkg, tier, from, to) => ({
  packageId: pkg._id, packageName: pkg.name, duration: String(pkg.pricing[tier].durationDays), durationDisplay: pkg.pricing[tier].durationDisplay,
  price: pkg.pricing[tier].price, status: 'active', startDate: days(from), endDate: days(to),
});
const sub = async (r) => (await Restaurant.findById(r.id).lean()).subscription;
const pay = (invoice) => { links[invoice.razorpay.linkId].status = 'paid'; };
const webhook = (linkId, secret = 'hook') => {
  const raw = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId } } } });
  return fetch(`http://127.0.0.1:${PORT}/api/webhook/razorpay`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', secret).update(raw).digest('hex') },
  });
};

test.before(async () => {
  payServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const [, , id, action] = req.url.split('/');
      let out;
      if (req.method === 'POST' && !id) {
        const b = JSON.parse(raw);
        out = { id: `plink_${Object.keys(links).length + 1}`, status: 'created', amount: b.amount, short_url: 'https://rzp.example/pay', body: b };
        links[out.id] = out;
      } else {
        out = links[id];
        if (action === 'cancel' && out) {
          if (out.status === 'paid') { res.statusCode = 400; return res.end('{"error":{"description":"already paid"}}'); }
          out.status = 'cancelled';
        }
      }
      if (!out) out = {};
      res.end(JSON.stringify(out.status === 'paid' ? { amount_paid: out.amount, ...out, payments: [{ payment_id: `pay_${out.id}`, status: 'captured' }] } : out));
    });
  }).listen(PAY_PORT);

  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  // An older trial plan and an older paid plan, saved before versions and module checks existed.
  const { STATIC_PACKAGES } = require('../constants/packagesCatalog');
  await Package.collection.insertMany(STATIC_PACKAGES.map(({ isTrial, ...p }) => ({
    ...p, features: p.features.filter((f) => !(isTrial && ['multi_staff', 'gst_reports'].includes(f))), createdAt: new Date(), updatedAt: new Date(),
  })));
  server = spawn(process.execPath, ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...ENV }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok).catch(() => false)) break;
    if (i > 60) throw new Error(`Server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  if (process.env.SHOW_LOG) server.stderr.pipe(process.stderr);
  const su = await User.create({ name: 'Root', email: 'root@x.test', password: 'x', role: 'super_admin', status: 'active' });
  superToken = generateAccessToken(su._id, 'super_admin');
  await admin('GET', '/packages');
  const all = await Package.find().lean();
  P = { trial: all.find((p) => /trial/i.test(p.name)), starter: all.find((p) => /starter/i.test(p.name)), pro: all.find((p) => /growth/i.test(p.name)), ent: all.find((p) => /enterprise/i.test(p.name)) };
});
test.after(async () => {
  server?.kill();
  payServer?.close();
  await mongoose.disconnect();
});

test('management routes need a super admin login; public routes stay open', async () => {
  const owner = await makeRestaurant();
  const locked = [
    ['GET', '/subscriptions'], ['POST', '/subscriptions'], ['GET', '/subscriptions/payment-requests'], ['PUT', '/subscriptions/payment-config'],
    ['GET', '/restaurants'], ['POST', '/restaurants'], ['PUT', `/restaurants/${owner.id}`], ['GET', `/restaurants/${owner.id}`], ['PATCH', '/restaurants/bulk/status'], ['PATCH', `/restaurants/${owner.id}/status`], ['POST', `/restaurants/${owner.id}/send-invite`],
    ['GET', '/leads'], ['PUT', `/leads/${owner.id}`], ['PUT', '/platform-settings'], ['POST', '/master-menu/items'], ['DELETE', `/master-menu/categories/${owner.id}`],
    ['POST', '/qr-templates'], ['DELETE', `/qr-templates/${owner.id}`], ['POST', '/cms/publish'], ['PUT', '/cms/config'],
    ['POST', '/packages'], ['PUT', `/packages/${owner.id}`], ['DELETE', `/packages/${owner.id}`], ['GET', '/modules'], ['GET', '/billing/summary'], ['PUT', '/billing/settings'],
  ];
  for (const [m, u] of locked) {
    assert.equal((await api(m, u, { body: m === 'GET' ? undefined : {} })).status, 401, `${m} ${u} without login`);
    assert.equal((await api(m, u, { token: owner.token, body: m === 'GET' ? undefined : {} })).status, 403, `${m} ${u} as an owner`);
  }
  for (const u of ['/packages', '/packages/catalog', '/platform-settings', '/master-menu/categories', '/qr-templates', '/cms', `/menu/public/${owner.slug}`]) {
    assert.equal((await api('GET', u)).status, 200, u);
  }
  const signUp = await api('POST', '/auth/register-super-admin', { body: { name: 'Bad', email: 'bad@x.test', password: 'secret123' } });
  assert.equal(signUp.status, 403);
  assert.equal((await admin('GET', '/restaurants')).status, 200);
});

test('older trial plans keep every module; plan edits survive', async () => {
  const trial = await Package.findById(P.trial._id).lean();
  assert.equal(trial.isTrial, true);
  assert.ok(trial.features.includes('multi_staff'));
  const r = await makeRestaurant(onPlan(P.trial, 0, -5, 25));
  const staff = await api('GET', '/restaurant/staff', { token: r.token });
  assert.equal(staff.status, 200, staff.message);
});

test('modules come from the plan, exceptions, maintenance and requirements', async () => {
  const r = await makeRestaurant(onPlan(P.starter, 0, -5, 85));
  const get = (u) => api('GET', u, { token: r.token });
  assert.equal((await get('/orders')).status, 200);
  assert.equal((await get('/restaurant/tables')).status, 200);
  const offers = await get('/offers');
  assert.deepEqual([offers.status, offers.code], [403, 'FEATURE_LOCKED']);
  assert.equal((await get('/restaurant/staff')).status, 403);

  assert.equal((await admin('PUT', `/modules/restaurants/${r.id}/offers_promos`, { mode: 'allow' })).status, 400, 'reason is needed');
  assert.equal((await admin('PUT', `/modules/restaurants/${r.id}/offers_promos`, { mode: 'allow', reason: 'Festival', until: days(3).toISOString().slice(0, 10) })).status, 200);
  assert.equal((await get('/offers')).status, 200);
  const blocked = await admin('PUT', `/modules/restaurants/${r.id}/qr_menu`, { mode: 'block', reason: 'Test' });
  assert.match(blocked.message, /also turns off/);
  assert.equal((await get('/orders')).status, 403, 'orders need the menu');
  await admin('DELETE', `/modules/restaurants/${r.id}/qr_menu`);
  assert.equal((await get('/orders')).status, 200);

  await admin('PATCH', '/modules/live_orders', { maintenance: true, maintenanceNote: 'Back at 5' });
  const down = await get('/orders');
  assert.deepEqual([down.status, down.code], [503, 'MODULE_MAINTENANCE']);
  await admin('PATCH', '/modules/live_orders', { maintenance: false });

  const view = (await get('/restaurant/subscription')).data.subscription;
  assert.ok(view.features.includes('offers_promos') && !view.features.includes('multi_staff'));
  const designer = await api('POST', '/restaurant/tables/qr', { token: r.token, body: { count: 1, templateId: r.id } });
  assert.equal(designer.feature, 'designer_qr');
});

test('ended plans: nothing is cut off until the switch is on, then service stops', async () => {
  const gone = await makeRestaurant(onPlan(P.pro, 0, -100, -10));
  const inGrace = await makeRestaurant(onPlan(P.pro, 0, -91, -1));
  const cancelled = await makeRestaurant({ ...onPlan(P.pro, 0, -5, 85), status: 'cancelled' });
  const none = await makeRestaurant();
  const orders = async (r) => (await api('GET', '/orders', { token: r.token })).status;
  assert.deepEqual([await orders(gone), await orders(cancelled), await orders(none)], [200, 200, 200]);
  const listed = (await admin('GET', '/billing/summary')).data.ended.map((x) => x.id);
  assert.ok(listed.includes(gone.id) && listed.includes(cancelled.id) && !listed.includes(inGrace.id));

  assert.equal((await admin('PUT', '/billing/settings', { enforceExpiry: true })).status, 200);
  assert.deepEqual([await orders(gone), await orders(inGrace), await orders(cancelled), await orders(none)], [403, 200, 403, 403]);
  const table = await Table.create({ restaurantId: gone.id, tableId: '1', tableNo: '1', status: 'active' });
  const order = await api('POST', '/orders/public/place-order', { body: { subdomain: gone.slug, tableId: String(table._id), items: [{ x: 1 }] } });
  assert.deepEqual([order.status, order.code], [403, 'ORDERS_OFF']);
  assert.equal((await api('GET', '/restaurant/subscription', { token: gone.token })).status, 200, 'the owner can still renew');
  assert.equal((await api('GET', '/restaurant/profile', { token: gone.token })).status, 200);
  await admin('PUT', '/billing/settings', { enforceExpiry: false });
});

test('checkout: server decides the price, webhook activates once', async () => {
  const r = await makeRestaurant();
  const out = await api('POST', '/restaurant/subscription/checkout', { token: r.token, body: { packageId: P.pro._id, duration: '3_months', amount: 1, price: 1 } });
  assert.equal(out.status, 200, out.message);
  const inv = await Invoice.findById(out.data.invoiceId).lean();
  assert.equal(inv.total, 4497);
  assert.match(inv.number, /^KA\/\d\d-\d\d\/\d{4}$/);
  const link = links[inv.razorpay.linkId];
  assert.equal(link.amount, 449700);
  assert.equal(link.body.callback_url, `https://admin.example/subscription?invoice=${inv._id}`);
  const again = await api('POST', '/restaurant/subscription/checkout', { token: r.token, body: { packageId: P.pro._id, duration: '3_months' } });
  assert.equal(again.data.invoiceId, out.data.invoiceId, 'pressing pay twice reuses the invoice');

  await webhook(link.id);
  assert.equal((await sub(r))?.packageName, undefined, 'a webhook for an unpaid link changes nothing');
  pay(inv);
  assert.equal((await webhook(link.id, 'wrong')).status, 400);
  assert.equal((await sub(r))?.packageName, undefined);
  await Promise.all([webhook(link.id), webhook(link.id), api('POST', `/restaurant/subscription/invoices/${inv._id}/verify`, { token: r.token })]);
  const s = await sub(r);
  assert.equal(s.packageName, P.pro.name);
  assert.ok(near(s.endDate, days(90), 60000), 'three signals still give 90 days');
  assert.equal(await Payment.countDocuments({ invoiceId: inv._id }), 1);
  assert.equal(await Subscription.countDocuments({ restaurantId: r.id, status: 'active' }), 1);
  const other = await makeRestaurant();
  assert.equal((await api('POST', `/restaurant/subscription/invoices/${inv._id}/pay`, { token: other.token })).status, 404);
});

test('renew adds time, upgrade gives credit, downgrade waits for the end', async () => {
  const r = await makeRestaurant(onPlan(P.starter, 2, -165, 200));
  const checkout = async (pkg, duration) => {
    const out = await api('POST', '/restaurant/subscription/checkout', { token: r.token, body: { packageId: pkg._id, duration } });
    assert.equal(out.status, 200, out.message);
    const inv = await Invoice.findById(out.data.invoiceId).lean();
    pay(inv);
    await webhook(inv.razorpay.linkId);
    return inv;
  };
  assert.equal((await checkout(P.starter, '3_months')).kind, 'renew');
  assert.ok(near((await sub(r)).endDate, days(290)));
  assert.equal((await sub(r)).paidValue, 4999 + 1497);

  const up = await checkout(P.pro, '12_months');
  const credit = Math.floor((6496 * 290) / 455);
  assert.equal(up.kind, 'upgrade');
  assert.ok(Math.abs(up.total - (14990 - credit)) <= 1, `total ${up.total}`);
  assert.ok(near((await sub(r)).endDate, days(365)));

  for (let i = 0; i < 12; i++) await Table.create({ restaurantId: r.id, tableId: `${i}`, tableNo: `${i}`, status: 'active' });
  const full = await api('POST', '/restaurant/subscription/quote', { token: r.token, body: { packageId: P.starter._id, duration: '3_months' } });
  assert.equal(full.code, 'TOO_MANY_TABLES');
  await Table.deleteMany({ restaurantId: r.id, tableId: { $in: ['10', '11'] } });
  assert.equal((await checkout(P.starter, '3_months')).kind, 'downgrade');
  assert.equal((await sub(r)).packageName, P.pro.name, 'the bigger plan stays until it ends');
  const blocked = await api('POST', '/restaurant/subscription/quote', { token: r.token, body: { packageId: P.ent._id, duration: '3_months' } });
  assert.equal(blocked.code, 'ALREADY_SCHEDULED');
  await Restaurant.updateOne({ _id: r.id }, { $set: { 'subscription.endDate': days(-0.01) } });
  await Subscription.updateOne({ restaurantId: r.id, status: 'scheduled' }, { $set: { startDate: days(-0.01) } });
  await runBillingJobs();
  assert.equal((await sub(r)).packageName, P.starter.name);
  assert.ok(near((await sub(r)).endDate, days(90)));
  assert.equal(await Subscription.countDocuments({ restaurantId: r.id, status: { $ne: 'replaced' } }), 1);
});

test('super admin can book an upgrade for the end of the running plan', async () => {
  const r = await makeRestaurant();
  const first = await admin('POST', '/subscriptions', { restaurantId: r.id, packageId: P.starter._id, duration: 90, paymentMode: 'paid', paymentMethod: 'cash' });
  assert.ok(first.success, first.message);
  const row = await Subscription.findOne({ restaurantId: r.id, status: 'active' });
  const quote = await admin('POST', '/billing/quote', { restaurantId: r.id, packageId: P.pro._id, duration: 90, atEnd: true });
  assert.equal(quote.data.credit, 0);
  assert.ok(near(quote.data.startsAt, row.endDate));
  const change = await admin('PATCH', `/subscriptions/${row._id}/package`, { packageId: P.pro._id, duration: 90, atEnd: true, paymentMode: 'paid', paymentMethod: 'upi' });
  assert.ok(change.success, change.message);
  assert.equal((await sub(r)).packageName, P.starter.name);
  const booked = await Subscription.findOne({ restaurantId: r.id, status: 'scheduled' });
  assert.equal(booked.packageName, P.pro.name);
  assert.ok(near(booked.startDate, row.endDate));
});

test('free trial: once only, and it cannot unlock another plan', async () => {
  const r = await makeRestaurant();
  const cheat = new FormData();
  cheat.append('packageId', String(P.ent._id));
  cheat.append('packageName', '1 Month Free Trial');
  cheat.append('duration', 'free_trial');
  cheat.append('amount', '0');
  assert.equal((await api('POST', '/restaurant/subscription/payment', { token: r.token, body: cheat })).status, 400);
  assert.equal((await sub(r))?.packageName, undefined);
  const start = () => api('POST', '/restaurant/subscription/checkout', { token: r.token, body: { packageId: P.trial._id, duration: 'free_trial' } });
  const both = await Promise.all([start(), start()]);
  assert.deepEqual(both.map((x) => x.status === 200).sort(), [false, true]);
  assert.ok(near((await sub(r)).endDate, days(30), 60000));
  assert.equal((await start()).status, 400);
});

test('UPI proof: price from the server, confirmed once', async () => {
  const r = await makeRestaurant(onPlan(P.starter, 0, -80, 10));
  const send = (amount) => {
    const f = new FormData();
    f.append('packageId', String(P.starter._id));
    f.append('duration', '3_months');
    f.append('durationDays', '3650');
    f.append('amount', amount);
    f.append('transactionRef', '402198765432');
    f.append('screenshot', new Blob([Buffer.from('iVBORw0KGgo=', 'base64')], { type: 'image/png' }), 'p.png');
    return api('POST', '/restaurant/subscription/payment', { token: r.token, body: f });
  };
  const sent = await send('1');
  assert.equal(sent.status, 201, sent.message);
  assert.deepEqual([sent.data.amount, sent.data.durationDays], [1497, 90]);
  assert.equal((await send('1')).status, 409);
  const confirm = () => admin('PATCH', `/subscriptions/payment-requests/${sent.data._id}`, { status: 'confirmed' });
  const res = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 409]);
  assert.ok(near((await sub(r)).endDate, days(100)));
  // A request sent before invoices existed
  const old = await makeRestaurant();
  const req = await RenewalRequest.create({ restaurantId: old.id, planName: P.pro.name, packageId: P.pro._id, durationDays: 90, amount: 4497, requestType: 'buy' });
  assert.equal((await admin('PATCH', `/subscriptions/payment-requests/${req._id}`, { status: 'confirmed' })).status, 200);
  assert.equal((await sub(old)).packageName, P.pro.name);
});

test('super admin: assign, book ahead, cancel, reactivate, invoices', async () => {
  const r = await makeRestaurant();
  const assign = (body) => admin('POST', '/subscriptions', { restaurantId: r.id, packageId: P.starter._id, duration: 90, ...body });
  const future = await assign({ startDate: days(5).toISOString().slice(0, 10), paymentMethod: 'cash' });
  assert.equal(future.status, 201, future.message);
  assert.equal((await sub(r))?.packageName, undefined, 'nothing starts early');
  const row = await Subscription.findOne({ restaurantId: r.id, status: 'scheduled' });
  assert.equal((await admin('PATCH', `/subscriptions/${row._id}/cancel`)).status, 200);

  const billed = await assign({ paymentMode: 'invoice', discount: 97 });
  assert.equal(billed.invoice.total, 1400);
  assert.equal((await sub(r))?.packageName, undefined, 'the plan waits for the payment');
  const paid = await admin('POST', `/billing/invoices/${billed.invoice._id}/pay`, { method: 'bank', reference: 'NEFT1' });
  assert.equal(paid.status, 200, paid.message);
  assert.equal((await sub(r)).packageName, P.starter.name);
  assert.equal((await admin('POST', `/billing/invoices/${billed.invoice._id}/pay`, { method: 'bank' })).status, 409);
  assert.equal((await admin('POST', `/billing/invoices/${billed.invoice._id}/void`, { reason: 'x' })).status, 409);

  const list = async () => (await admin('GET', `/subscriptions?search=${encodeURIComponent((await Restaurant.findById(r.id)).name)}&limit=50`)).data.filter((x) => x.restaurantId === r.id && x.status !== 'cancelled');
  const cur = (await list())[0];
  assert.equal((await list()).length, 1);
  assert.equal((await admin('PATCH', `/subscriptions/${cur._id}/cancel`, { when: 'now' })).status, 200);
  assert.equal((await sub(r)).status, 'cancelled');
  const before = await Subscription.countDocuments({ restaurantId: r.id });
  for (let i = 0; i < 3; i++) await admin('GET', '/subscriptions');
  assert.equal(await Subscription.countDocuments({ restaurantId: r.id }), before, 'opening the list adds no rows');
  assert.equal((await admin('PATCH', `/subscriptions/${cur._id}/reactivate`)).status, 200);
  const renewed = await admin('POST', `/subscriptions/${cur._id}/renew`, { durationDays: 180, paymentMethod: 'upi' });
  assert.equal(renewed.status, 200, renewed.message);
  assert.equal(renewed.invoice.total, 2699, 'renewal uses the 6 month price');
  assert.ok(near((await sub(r)).endDate, days(270)));
  const changed = await admin('PATCH', `/subscriptions/${cur._id}/package`, { packageId: P.ent._id, duration: 365, paymentMode: 'free' });
  assert.equal(changed.status, 200, changed.message);
  assert.deepEqual([(await sub(r)).packageName, (await sub(r)).paidValue], [P.ent.name, 0]);

  const setup = await admin('POST', '/billing/invoices', { restaurantId: r.id, label: 'Printed standees', amount: 1200 });
  assert.equal((await admin('POST', `/billing/invoices/${setup.data._id}/void`, { reason: 'Wrong amount' })).status, 200);
  await admin('PUT', '/billing/settings', { gstRate: 18, gstin: '27AAAAA0000A1Z5' });
  const taxed = await admin('POST', '/billing/invoices', { restaurantId: r.id, label: 'Setup', amount: 1000 });
  assert.deepEqual([taxed.data.tax, taxed.data.total], [180, 1180]);
  await admin('PUT', '/billing/settings', { gstRate: 0 });
  const numbers = (await Invoice.find().lean()).map((i) => i.number);
  assert.equal(new Set(numbers).size, numbers.length);
});

test('plan versions: customers keep what they bought until they renew', async () => {
  const bad = await admin('POST', '/packages', { name: 'Broken', description: 'x', maxTables: 5, features: ['live_orders'], pricing: [{ durationDays: 90, price: 500 }] });
  assert.match(bad.message, /needs/);
  const made = await admin('POST', '/packages', { name: 'Cafe Lite', description: 'Small cafes', maxTables: 5, features: ['qr_menu', 'live_orders', 'table_sessions', 'wifi_sharing'], pricing: [{ durationDays: 90, price: 900 }] });
  assert.equal(made.status, 201, made.message);
  const id = made.data._id;
  assert.ok(!(await api('GET', '/packages')).data.some((p) => p._id === id), 'drafts are hidden');
  await admin('PATCH', `/packages/${id}/status`);
  const lite = await Package.findById(id).lean();
  const r = await makeRestaurant(onPlan(lite, 0, -10, 80));
  const features = async () => (await api('GET', '/restaurant/subscription', { token: r.token })).data.subscription;
  const edit = await admin('PUT', `/packages/${id}`, { features: ['qr_menu', 'live_orders', 'table_sessions'], maxTables: 3, pricing: [{ durationDays: 90, price: 1000 }] });
  assert.match(edit.message, /Version 2/);
  assert.ok((await features()).features.includes('wifi_sharing'));
  assert.equal((await features()).maxTables, 5);
  const versions = (await admin('GET', `/packages/${id}/versions`)).data;
  assert.deepEqual(versions.map((v) => [v.version, v.customers, v.features.length]), [[2, 0, 3], [1, 1, 4]]);
  await admin('PUT', `/packages/${id}`, { maxTables: 8, applyToCurrent: true });
  assert.equal((await features()).maxTables, 8);
  assert.equal((await admin('DELETE', `/packages/${id}`)).status, 409);
  const own = await admin('POST', '/packages', { name: 'Only for one', description: 'x', maxTables: 5, features: ['qr_menu'], pricing: [{ durationDays: 90, price: 500 }], restaurantId: r.id, publish: true });
  assert.ok(!(await api('GET', '/packages')).data.some((p) => p._id === own.data._id));
  const stranger = await makeRestaurant();
  assert.equal((await api('POST', '/restaurant/subscription/quote', { token: stranger.token, body: { packageId: own.data._id, duration: 90 } })).status, 404);
});

test('renewal job sends one invoice and catches a missed webhook', async () => {
  const r = await makeRestaurant(onPlan(P.starter, 0, -85, 5));
  const quiet = await makeRestaurant({ ...onPlan(P.starter, 0, -85, 5), cancelAtEnd: true });
  await runBillingJobs();
  await runBillingJobs();
  const invoices = await Invoice.find({ restaurantId: r.id });
  assert.equal(invoices.length, 1);
  assert.equal(await Invoice.countDocuments({ restaurantId: quiet.id }), 0);
  const Notification = require('../models/Notification');
  assert.equal(await Notification.countDocuments({ restaurantId: r.id, title: 'Your plan ends soon' }), 1);
  const out = await api('POST', `/restaurant/subscription/invoices/${invoices[0]._id}/pay`, { token: r.token });
  assert.equal(out.data.url, 'https://rzp.example/pay');
  pay(await Invoice.findById(invoices[0]._id).lean());
  await runBillingJobs();
  assert.ok(near((await sub(r)).endDate, days(95)));
  const kpi = (await admin('GET', '/super-admin/analytics')).data.kpi;
  const total = (await Payment.find().lean()).reduce((s, p) => s + p.amount, 0);
  assert.equal(kpi.totalRevenue, total);
});
