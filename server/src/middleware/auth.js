const jwt  = require('jsonwebtoken');
const User = require('../models/User');
const { errorResponse } = require('../utils/response');

/**
 * userFromToken — verifies a JWT and loads the user it belongs to.
 * Shared by the HTTP `protect` middleware and the Socket.io handshake so both
 * apply exactly the same rules. Returns { user } or { error, status }.
 */
const userFromToken = async (token) => {
  if (!token) return { error: 'Not authenticated — please log in', status: 401 };

  let decoded;
  try {
    // Verify signature + expiry
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return { error: 'Session expired — please log in again', status: 401 };
    }
    return { error: 'Invalid token', status: 401 };
  }

  // Fetch fresh user — catches deleted/blocked accounts mid-session
  const user = await User.findById(decoded.id).select(
    '+isEmailConfirmed +isBlocked'
  );

  if (!user) return { error: 'User no longer exists', status: 401 };

  // Tokens issued before the last password reset are revoked
  if ((decoded.v ?? 0) !== (user.tokenVersion ?? 0)) {
    return { error: 'Session expired — please log in again', status: 401 };
  }
  if (user.isBlocked) return { error: 'Your account has been suspended', status: 403 };
  if (!user.isEmailConfirmed) {
    return { error: 'Please verify your email before continuing', status: 403 };
  }

  return { user };
};

/**
 * protect — verifies JWT, attaches req.user to every protected route.
 * Usage: router.get('/me', protect, handler)
 */
const protect = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    const { user, error, status } = await userFromToken(token);
    if (error) return errorResponse(res, error, status);

    req.user = user;

    // Bump last-activity timestamp — fire-and-forget, doesn't block the request
    User.updateOne({ _id: user._id }, { lastActiveAt: new Date() }).catch(() => {});

    next();
  } catch (err) {
    next(err);
  }
};

/**
 * adminOnly — must come AFTER protect.
 * Usage: router.get('/admin/users', protect, adminOnly, handler)
 */
const adminOnly = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return errorResponse(res, 'Admin access required', 403);
  }
  next();
};

/**
 * optionalAuth — attaches req.user if token present, but doesn't block.
 * Used for public routes that behave differently when logged in
 * (e.g. listings page — shows heart state if authenticated).
 */
const optionalAuth = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }
    if (!token) return next(); // no token — fine, continue as guest

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user    = await User.findById(decoded.id);
    const current = (decoded.v ?? 0) === (user?.tokenVersion ?? 0);
    if (user && !user.isBlocked && current) req.user = user;
  } catch {
    // Invalid token — treat as guest, don't throw
  }
  next();
};

/**
 * generateToken — creates a signed JWT for a user. Pass the user document so
 * the token carries its tokenVersion (see User.tokenVersion).
 */
const generateToken = (user) =>
  jwt.sign({ id: user._id, v: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

module.exports = { protect, adminOnly, optionalAuth, generateToken, userFromToken };
