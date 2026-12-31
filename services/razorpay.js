const crypto = require('crypto');
const { fail } = require('../utils/httpError');

const isConfigured = () => Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const isTestMode = () => String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_');
const hasWebhookSecret = () => Boolean(process.env.RAZORPAY_WEBHOOK_SECRET);

async function call(method, path, body) {
  if (!isConfigured()) fail(409, 'Online payment is not set up yet. Add the Razorpay keys to the server settings.', 'RAZORPAY_NOT_SET');
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch(`${process.env.RAZORPAY_API_URL || 'https://api.razorpay.com/v1'}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  }).catch(() => fail(502, 'Could not reach Razorpay. Please try again.'));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(502, `Razorpay: ${data.error?.description || `error ${res.status}`}`);
  return data;
}

/** `amount` is in rupees. */
const createLink = ({ amount, reference, description, name, email, phone, callbackUrl, expiresAt }) =>
  call('POST', '/payment_links', {
    amount: Math.round(amount * 100),
    currency: 'INR',
    accept_partial: false,
    reference_id: reference,
    description,
    customer: { name, ...(email ? { email } : {}), ...(phone ? { contact: phone } : {}) },
    notify: { sms: false, email: false },
    reminder_enable: false,
    ...(callbackUrl ? { callback_url: callbackUrl, callback_method: 'get' } : {}),
    ...(expiresAt ? { expire_by: Math.floor(expiresAt.getTime() / 1000) } : {}),
  });
const getLink = (id) => call('GET', `/payment_links/${encodeURIComponent(id)}`);
const cancelLink = (id) => call('POST', `/payment_links/${encodeURIComponent(id)}/cancel`);
const testConnection = () => call('GET', '/payments?count=1');

function validWebhook(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature || !rawBody) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

module.exports = { isConfigured, isTestMode, hasWebhookSecret, createLink, getLink, cancelLink, testConnection, validWebhook };
