const User = require('../models/User');
const Restaurant = require('../models/Restaurant');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const generateToken = require('../utils/generateToken');
const {
  generateAccessToken,
  generateRefreshToken,
  setAuthCookiesAndTokens,
  JWT_SECRET,
  JWT_REFRESH_SECRET
} = require('../utils/generateToken');

const ACCESS_REMEMBER_TTL = '3d';
const REFRESH_REMEMBER_TTL = '3d';
const REMEMBER_COOKIE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
const SLIDING_SESSION_ROTATE_BELOW_SEC = 66 * 60 * 60; // slide forward if < 66h left (>= 6h used)

/**
 * Resolve role, permissions, and owner/staff claims consistently across login,
 * token refresh, and session restore endpoints.
 */
async function resolveRestaurantClaims(user, { updateLastLogin = false } = {}) {
  let roleId = user.role === 'super_admin' ? 'super_admin' : 'admin';
  let roleName = user.role === 'super_admin' ? 'Super Admin' : 'Restaurant Admin';
  let permissions = [];
  let isOwner = user.role === 'restaurant_admin';
  let isStaff = false;
  let displayName = user.name;

  if (user.role === 'restaurant_admin') {
    const Staff = require('../models/Staff');
    const staffDoc = await Staff.findOne({
      email: user.email.toLowerCase(),
      restaurantId: user.restaurantId,
      status: { $ne: 'deleted' },
    });

    if (staffDoc) {
      roleId = staffDoc.roleId || 'manager';
      roleName = staffDoc.roleName || 'Floor Manager';
      permissions = staffDoc.permissions || [];
      isOwner = Boolean(staffDoc.isOwner);
      isStaff = !staffDoc.isOwner;
      displayName = staffDoc.name || user.name;
      if (updateLastLogin) {
        staffDoc.lastLoginAt = new Date();
        await staffDoc.save();
      }
    }
  }

  return {
    displayName,
    extraClaims: {
      roleId,
      roleName,
      permissions,
      isOwner,
      isStaff,
      name: displayName,
      email: user.email,
    },
  };
}

/**
 * Verify a 3-day refresh token and slide the session forward by issuing a fresh
 * 3-day access token and a rotated 3-day refresh token.
 */
async function issueSessionFromRefreshToken(res, token) {
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_REFRESH_SECRET);
  } catch {
    return { errorStatus: 401, message: 'Invalid or expired refresh token' };
  }

  if (decoded.tokenType && decoded.tokenType !== 'refresh') {
    return { errorStatus: 401, message: 'Invalid token type' };
  }

  const user = await User.findById(decoded.userId).select('-password');
  if (!user) {
    return { errorStatus: 401, message: 'User not found' };
  }
  if (user.status !== 'active') {
    return { errorStatus: 403, message: 'Your account is inactive. Please contact administrator.' };
  }
  if (user.role !== 'restaurant_admin' && user.role !== 'super_admin') {
    return { errorStatus: 403, message: 'Refresh token is only supported for admin accounts' };
  }
  if (user.role === 'restaurant_admin' && user.restaurantId) {
    const restro = await Restaurant.findById(user.restaurantId).select('status');
    if (restro && restro.status !== 'active') {
      return { errorStatus: 403, message: 'Your restaurant account is inactive. Please contact administrator.' };
    }
  }
  if (!user.refreshToken || user.refreshToken !== token) {
    return { errorStatus: 401, message: 'Refresh token has been revoked' };
  }

  const { displayName, extraClaims } = await resolveRestaurantClaims(user);
  const newAccessToken = generateAccessToken(
    user._id,
    user.role,
    user.restaurantId,
    ACCESS_REMEMBER_TTL,
    extraClaims
  );
  const newRefreshToken = generateRefreshToken(
    user._id,
    user.role,
    user.restaurantId,
    REFRESH_REMEMBER_TTL
  );

  user.refreshToken = newRefreshToken;
  await user.save();

  const isProd = process.env.NODE_ENV === 'production';

  res.cookie('jwt', newAccessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: REMEMBER_COOKIE_MAX_AGE_MS,
  });

  res.cookie('refreshToken', newRefreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: REMEMBER_COOKIE_MAX_AGE_MS,
  });

  return {
    token: newAccessToken,
    refreshToken: newRefreshToken,
    rememberMe: true,
    user: {
      _id: user._id,
      name: displayName,
      email: user.email,
      role: user.role,
      restaurantId: user.restaurantId,
      roleId: extraClaims.roleId,
      roleName: extraClaims.roleName,
      permissions: extraClaims.permissions,
      isStaff: extraClaims.isStaff,
      isOwner: extraClaims.isOwner,
    },
  };
}

// @desc    Auth user (login) & get token
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const { email, password, rememberMe, portal } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email and password' });
    }

    // Check for user email
    const user = await User.findOne({ email });

    // Check if user exists and password matches
    if (user && (await bcrypt.compare(password, user.password))) {
      if (user.status !== 'active') {
        return res.status(403).json({ success: false, message: 'Your account is inactive. Please contact administrator.' });
      }

      if (portal === 'restaurant_admin' && user.role !== 'restaurant_admin') {
        return res.status(403).json({
          success: false,
          message: 'Authentication failed: Super Admin or non-restaurant accounts cannot log in from the Restaurant Partner portal.',
        });
      }

      if (portal === 'super_admin' && user.role !== 'super_admin') {
        return res.status(403).json({
          success: false,
          message: 'Authentication failed: Super Admin credentials are required.',
        });
      }

      // If restaurant admin, verify associated restaurant is active as well
      if (user.role === 'restaurant_admin' && user.restaurantId) {
        const restro = await Restaurant.findById(user.restaurantId).select('status');
        if (restro && restro.status !== 'active') {
          return res.status(403).json({ success: false, message: 'Your restaurant account is inactive. Please contact administrator.' });
        }
      }

      const { displayName, extraClaims } = await resolveRestaurantClaims(user, { updateLastLogin: true });

      const isRemember = Boolean(rememberMe);
      const { accessToken, refreshToken } = setAuthCookiesAndTokens(res, user, isRemember, extraClaims);

      // Update last login timestamp and refresh token record
      user.lastLoginAt = new Date();
      user.refreshToken = isRemember ? refreshToken : null;
      await user.save();

      res.status(200).json({
        success: true,
        data: {
          user: {
            _id: user._id,
            name: displayName,
            email: user.email,
            role: user.role,
            roleId: extraClaims.roleId,
            roleName: extraClaims.roleName,
            permissions: extraClaims.permissions,
            isOwner: extraClaims.isOwner,
            isStaff: extraClaims.isStaff,
            restaurantId: user.restaurantId,
          },
          token: accessToken,
          refreshToken: refreshToken || undefined,
          rememberMe: isRemember,
        },
        message: 'Logged in successfully',
      });
    } else {
      res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Register super admin (Seed endpoint)
// @route   POST /api/auth/register-super-admin
// @access  Public (Should be protected or removed in production)
const registerSuperAdmin = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    // Only the very first super admin can be created without a login.
    const superAdminExists = await User.exists({ role: 'super_admin' });
    if (superAdminExists && req.user?.role !== 'super_admin') {
      return res.status(403).json({ success: false, message: 'Sign in as a super admin to add another super admin' });
    }

    const userExists = await User.findOne({ email });

    if (userExists) {
      return res.status(400).json({ success: false, message: 'User already exists' });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      role: 'super_admin'
    });

    if (user) {
      const token = generateToken(res, user._id, user.role, user.restaurantId);

      res.status(201).json({
        success: true,
        data: {
          user: {
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role
          },
          token
        },
        message: 'Super admin created successfully'
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Refresh access token using refresh token
// @route   POST /api/auth/refresh-token
// @access  Public
const refreshTokenHandler = async (req, res) => {
  try {
    let token = req.body?.refreshToken || req.cookies?.refreshToken;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'No refresh token provided' });
    }

    const sessionResult = await issueSessionFromRefreshToken(res, token);
    if (sessionResult.errorStatus) {
      return res.status(sessionResult.errorStatus).json({
        success: false,
        message: sessionResult.message,
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        token: sessionResult.token,
        refreshToken: sessionResult.refreshToken,
        user: sessionResult.user,
      },
      message: 'Token refreshed successfully',
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Restore active session (either valid access JWT or valid remembered refresh token)
// @route   GET /api/auth/session
// @access  Public
const getSessionHandler = async (req, res) => {
  try {
    let accessToken = null;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      accessToken = req.headers.authorization.split(' ')[1];
    } else if (req.cookies?.jwt) {
      accessToken = req.cookies.jwt;
    }

    if (accessToken) {
      try {
        const decoded = jwt.verify(accessToken, JWT_SECRET);
        if (!decoded.tokenType || decoded.tokenType === 'access') {
          const user = await User.findById(decoded.userId).select('-password');
          if (user && user.status === 'active' && (user.role === 'restaurant_admin' || user.role === 'super_admin')) {
            if (user.role === 'restaurant_admin' && user.restaurantId) {
              const restro = await Restaurant.findById(user.restaurantId).select('status');
              if (restro && restro.status !== 'active') {
                return res.status(403).json({
                  success: false,
                  message: 'Your restaurant account is inactive. Please contact administrator.',
                });
              }
            }

            const rememberActive = Boolean(user.refreshToken);
            const secondsRemaining = (decoded.exp || 0) - Math.floor(Date.now() / 1000);
            // If user checked Remember Me and returns after >= 6h, slide their 3-day session forward
            if (rememberActive && secondsRemaining < SLIDING_SESSION_ROTATE_BELOW_SEC) {
              const slid = await issueSessionFromRefreshToken(res, user.refreshToken);
              if (!slid.errorStatus) {
                return res.status(200).json({ success: true, data: slid });
              }
            }

            const { displayName, extraClaims } = await resolveRestaurantClaims(user);
            return res.status(200).json({
              success: true,
              data: {
                token: accessToken,
                refreshToken: rememberActive ? user.refreshToken : undefined,
                rememberMe: rememberActive,
                user: {
                  _id: user._id,
                  name: displayName,
                  email: user.email,
                  role: user.role,
                  restaurantId: user.restaurantId,
                  roleId: extraClaims.roleId,
                  roleName: extraClaims.roleName,
                  permissions: extraClaims.permissions,
                  isStaff: extraClaims.isStaff,
                  isOwner: extraClaims.isOwner,
                },
              },
            });
          }
        }
      } catch {
        // Access token missing/expired — fall through to refresh token check
      }
    }

    const refreshToken = req.cookies?.refreshToken || req.headers['x-refresh-token'];
    if (!refreshToken) {
      return res.status(401).json({ success: false, message: 'No active session' });
    }

    const refreshed = await issueSessionFromRefreshToken(res, refreshToken);
    if (refreshed.errorStatus) {
      return res.status(refreshed.errorStatus).json({
        success: false,
        message: refreshed.message,
      });
    }

    return res.status(200).json({
      success: true,
      data: refreshed,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Logout user / clear cookie & invalidate refresh token
// @route   POST /api/auth/logout
// @access  Public
const logoutUser = async (req, res) => {
  try {
    let token = req.cookies?.jwt || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.split(' ')[1] : null);
    const refreshTok = req.cookies?.refreshToken || req.body?.refreshToken || null;
    const decoded = token ? jwt.decode(token) : (refreshTok ? jwt.decode(refreshTok) : null);
    if (decoded?.userId) {
      await User.findByIdAndUpdate(decoded.userId, { refreshToken: null }).catch(() => {});
    }

    const isProd = process.env.NODE_ENV === 'production';
    res.cookie('jwt', '', {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      expires: new Date(0),
    });
    res.cookie('refreshToken', '', {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      expires: new Date(0),
    });

    return res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Setup password via invite token
// @route   POST /api/auth/setup-password
// @access  Public
const setupPassword = async (req, res) => {
  try {
    const { token, password } = req.body;

    if (!token || !password) {
      return res.status(400).json({ success: false, message: 'Please provide token and new password' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // 1. Check if token belongs to an invited Staff member
    const Staff = require('../models/Staff');
    const staffMember = await Staff.findOne({
      activationToken: token,
      tokenExpiresAt: { $gte: new Date() },
    });

    if (staffMember) {
      staffMember.status = 'active';
      staffMember.activatedAt = new Date();
      staffMember.activationToken = null;
      staffMember.tokenExpiresAt = null;
      await staffMember.save();

      // Find or create associated User account for staff member
      let user = await User.findOne({ email: staffMember.email.toLowerCase() });
      if (!user) {
        user = new User({
          name: staffMember.name,
          email: staffMember.email.toLowerCase(),
          phone: staffMember.phone || '',
          password: hashedPassword,
          role: 'restaurant_admin',
          restaurantId: staffMember.restaurantId,
          status: 'active',
        });
      } else {
        user.password = hashedPassword;
        user.status = 'active';
        user.restaurantId = staffMember.restaurantId;
      }
      await user.save();

      return res.status(200).json({
        success: true,
        message: 'Account activated and password set successfully! You can now login.',
      });
    }

    // 2. Otherwise check User with JWT token or resetPasswordToken
    let user = null;
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
      if (decoded?.id) {
        user = await User.findById(decoded.id);
      }
    } catch (jwtErr) {
      // not a JWT, check if it's a resetPasswordToken
      user = await User.findOne({
        resetPasswordToken: token,
        resetPasswordExpire: { $gte: Date.now() },
      });
    }

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid or expired activation token' });
    }

    user.password = hashedPassword;
    user.status = 'active';
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password set successfully! You can now login.',
    });
  } catch (error) {
    console.error('setupPassword error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Failed to setup password' });
  }
};

const crypto = require('crypto');
const sendEmail = require('../utils/sendEmail');

// Helper regex for email validation
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// @desc    Request password reset link
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    // 1. Input validations
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      return res.status(400).json({ success: false, message: 'Invalid email address format' });
    }

    // 2. Find user
    const user = await User.findOne({ email: trimmedEmail });

    // Security practice: Return success even if user not found to prevent user enumeration
    if (!user) {
      return res.status(200).json({
        success: true,
        message: 'If an account exists with this email, a password reset link has been sent.'
      });
    }

    // 3. Generate secure reset token
    const resetToken = crypto.randomBytes(32).toString('hex');

    // Hash token and store in user model
    user.resetPasswordToken = crypto.createHash('sha256').update(resetToken).digest('hex');
    user.resetPasswordExpire = Date.now() + 30 * 60 * 1000; // 30 minutes

    await user.save();

    // 4. Create reset URL
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const resetUrl = `${frontendUrl}/reset-password?token=${resetToken}&email=${encodeURIComponent(user.email)}`;

    // 5. Send email
    const message = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background-color: #fffaf5; border: 1px solid #ede4dc; border-radius: 12px; color: #2b2118;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h2 style="color: #d9480f; margin: 0; font-size: 24px;">KuchAur Restaurant Platform</h2>
          <p style="color: #786154; margin-top: 4px; font-size: 13px;">Password Reset Request</p>
        </div>
        <p style="font-size: 15px; line-height: 1.6;">Hello <strong>${user.name || 'Admin'}</strong>,</p>
        <p style="font-size: 14px; line-height: 1.6; color: #4a3b32;">
          You requested to reset your password for your restaurant admin account. Please click the button below to set a new password:
        </p>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${resetUrl}" style="background-color: #d9480f; color: #ffffff; padding: 12px 28px; font-size: 14px; font-weight: bold; text-decoration: none; border-radius: 8px; display: inline-block;">
            Reset Password
          </a>
        </div>
        <p style="font-size: 12px; color: #786154; line-height: 1.5;">
          This link will expire in <strong>30 minutes</strong>. If you did not request this reset, you can safely ignore this email; your password will remain unchanged.
        </p>
        <hr style="border: none; border-top: 1px solid #ede4dc; margin: 20px 0;" />
        <p style="font-size: 11px; color: #9c887e; text-align: center;">
          &copy; ${new Date().getFullYear()} KuchAur Technologies. All rights reserved.
        </p>
      </div>
    `;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Reset Your Restaurant Admin Password - KuchAur',
        html: message,
      });

      return res.status(200).json({
        success: true,
        message: 'If an account exists with this email, a password reset link has been sent.'
      });
    } catch (emailError) {
      console.error('Email sending failed:', emailError);
      user.resetPasswordToken = undefined;
      user.resetPasswordExpire = undefined;
      await user.save();

      return res.status(500).json({
        success: false,
        message: 'Email delivery failed. Please check SMTP settings or try again later.'
      });
    }
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ success: false, message: 'Server error processing request' });
  }
};

// @desc    Reset password using token
// @route   POST /api/auth/reset-password
// @access  Public
const resetPassword = async (req, res) => {
  try {
    const { token, password, confirmPassword } = req.body;

    // 1. Input validations
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ success: false, message: 'Reset token is required' });
    }

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ success: false, message: 'New password is required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long' });
    }

    if (password.length > 128) {
      return res.status(400).json({ success: false, message: 'Password is too long (maximum 128 characters)' });
    }

    if (confirmPassword !== undefined && password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }

    // 2. Hash token to look up in DB
    const hashedToken = crypto.createHash('sha256').update(token.trim()).digest('hex');

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpire: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset link. Please request a new one.'
      });
    }

    // 3. Hash new password
    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(password, salt);

    // 4. Clear reset token & expire
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password reset successful! You can now log in with your new password.'
    });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ success: false, message: 'Server error resetting password' });
  }
};

// @desc Save device push token (for mobile app lock-screen alerts)
// @route POST /api/auth/push-token
// @access Protected
const savePushToken = async (req, res) => {
  try {
    const { pushToken } = req.body;
    if (!pushToken) {
      return res.status(400).json({ success: false, message: 'pushToken is required' });
    }

    const { registerDevicePushToken } = require('../utils/pushNotification');
    await registerDevicePushToken(req.user._id, req.user.email, req.user.restaurantId, pushToken);

    return res.status(200).json({
      success: true,
      message: 'Push token registered successfully',
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  setupPassword,
  loginUser,
  refreshTokenHandler,
  getSessionHandler,
  registerSuperAdmin,
  logoutUser,
  forgotPassword,
  resetPassword,
  savePushToken
};

