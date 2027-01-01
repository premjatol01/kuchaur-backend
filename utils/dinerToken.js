const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('./generateToken');

const cleanMobile = (value) => {
  const digits = String(value || '').replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? digits : null;
};

/** Proof that this phone number passed the OTP check. Sent back by the diner's browser. */
const signDinerToken = (mobile) => jwt.sign({ mobile: cleanMobile(mobile), tokenType: 'diner' }, JWT_SECRET, { expiresIn: '12h' });

/** The verified mobile number of the diner making this request, or null. */
const dinerMobile = (req) => {
  const token = req.headers['x-diner-token'] || req.body?.dinerToken;
  if (!token) return null;
  try {
    const claims = jwt.verify(String(token), JWT_SECRET);
    return claims.tokenType === 'diner' ? cleanMobile(claims.mobile) : null;
  } catch {
    return null;
  }
};

module.exports = { cleanMobile, signDinerToken, dinerMobile };
