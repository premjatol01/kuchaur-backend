const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { JWT_SECRET } = require('../utils/generateToken');

/** Fills `req.user` when a valid login is sent. Never blocks, for pages that are also public. */
const optionalAuth = async (req, res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.split(' ')[1] : req.cookies?.jwt;
  if (token) {
    try {
      const { userId } = jwt.verify(token, JWT_SECRET);
      const user = await User.findById(userId).select('-password');
      if (user?.status === 'active') req.user = user;
    } catch {
      // An expired or wrong token simply means a public visitor.
    }
  }
  next();
};

module.exports = { optionalAuth };
