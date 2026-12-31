const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  loginUser,
  refreshTokenHandler,
  getSessionHandler,
  registerSuperAdmin,
  logoutUser,
  setupPassword,
  forgotPassword,
  resetPassword,
  savePushToken
} = require('../controllers/auth');

router.post('/login', loginUser);
router.post('/refresh-token', refreshTokenHandler);
router.get('/session', getSessionHandler);
router.post('/setup-password', setupPassword);
// Open only until the first super admin exists; after that a super admin login is needed.
router.post(
  '/register-super-admin',
  (req, res, next) => (req.headers.authorization || req.cookies?.jwt ? protect(req, res, next) : next()),
  registerSuperAdmin
);
router.post('/logout', logoutUser);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.post('/push-token', protect, savePushToken);

module.exports = router;
