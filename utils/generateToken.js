const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'kuchaur_super_secret_key_2026';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || (JWT_SECRET + '_refresh_2026');

const ACCESS_TOKEN_REMEMBER_TTL = '3d';
const REFRESH_TOKEN_REMEMBER_TTL = '3d';
const ACCESS_TOKEN_DEFAULT_TTL = '1d';
const REMEMBER_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 1 day

/**
 * Generate Access Token
 * @param {string} userId
 * @param {string} role
 * @param {string} restaurantId
 * @param {string} expiresIn
 */
const generateAccessToken = (userId, role, restaurantId, expiresIn = ACCESS_TOKEN_DEFAULT_TTL, extraClaims = {}) => {
  return jwt.sign(
    { userId, role, restaurantId, tokenType: 'access', ...extraClaims },
    JWT_SECRET,
    { expiresIn }
  );
};

/**
 * Generate Refresh Token
 * @param {string} userId
 * @param {string} role
 * @param {string} restaurantId
 * @param {string} expiresIn
 */
const generateRefreshToken = (userId, role, restaurantId, expiresIn = REFRESH_TOKEN_REMEMBER_TTL) => {
  return jwt.sign(
    { userId, role, restaurantId, tokenType: 'refresh' },
    JWT_REFRESH_SECRET,
    { expiresIn }
  );
};

/**
 * Set HTTP cookies and return tokens based on rememberMe flag.
 *   - rememberMe === true: 3-day access token + 3-day sliding refresh token
 *   - rememberMe === false: 1-day (24h) access token ONLY (no refresh token)
 */
const setAuthCookiesAndTokens = (res, user, rememberMe = false, extraClaims = {}) => {
  const supportsRemember =
    user.role === 'restaurant_admin' ||
    user.role === 'staff' ||
    user.role === 'super_admin';
  const isProd = process.env.NODE_ENV === 'production';

  let accessToken;
  let refreshToken = null;

  if (supportsRemember && rememberMe) {
    // Remember Me checked: 3-day access token + 3-day rolling refresh token
    accessToken = generateAccessToken(user._id, user.role, user.restaurantId, ACCESS_TOKEN_REMEMBER_TTL, extraClaims);
    refreshToken = generateRefreshToken(user._id, user.role, user.restaurantId, REFRESH_TOKEN_REMEMBER_TTL);

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: REMEMBER_MAX_AGE_MS,
    });

    res.cookie('jwt', accessToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: REMEMBER_MAX_AGE_MS,
    });
  } else {
    // Remember Me NOT checked: Access token expires strictly in 1 day (24 hours)
    accessToken = generateAccessToken(user._id, user.role, user.restaurantId, ACCESS_TOKEN_DEFAULT_TTL, extraClaims);

    res.cookie('refreshToken', '', {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      expires: new Date(0),
    });

    res.cookie('jwt', accessToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: DEFAULT_MAX_AGE_MS,
    });
  }

  return { accessToken, refreshToken };
};

// Legacy default export for backwards compatibility
const generateToken = (res, userId, role, restaurantId) => {
  return generateAccessToken(userId, role, restaurantId, '1d');
};

module.exports = generateToken;
module.exports.generateAccessToken = generateAccessToken;
module.exports.generateRefreshToken = generateRefreshToken;
module.exports.setAuthCookiesAndTokens = setAuthCookiesAndTokens;
module.exports.JWT_SECRET = JWT_SECRET;
module.exports.JWT_REFRESH_SECRET = JWT_REFRESH_SECRET;
