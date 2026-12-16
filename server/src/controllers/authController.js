const { v4: uuidv4 }           = require('uuid');
const User                     = require('../models/User');
const { generateToken }        = require('../middleware/auth');
const { successResponse, errorResponse } = require('../utils/response');
const {
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require('../utils/email');
const { deleteUserAccount } = require('../utils/accountCleanup');
const { destroyImages } = require('../utils/cloudinaryAssets');
const { renderMessagePage, renderResetPasswordForm } = require('../utils/htmlPage');

// Verification/reset links are tapped straight from an email in a browser —
// there's no separate web client in this project, so the API renders a small
// HTML page itself for those requests instead of returning raw JSON.
const wantsHtml = (req) => req.accepts(['html', 'json']) === 'html';

// The verification email promises the link works for 24 hours
const VERIFY_LINK_TTL_MS = 24 * 60 * 60 * 1000;

// ── POST /api/auth/register ───────────────────────────────────────────────────
const register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    // Check duplicate email
    const existing = await User.findOne({ email });
    if (existing) {
      return errorResponse(res, 'An account with this email already exists', 409);
    }

    // Registration is limited to UCF emails (see registerRules), so every
    // new account is a verified student
    const isVerifiedStudent = email.toLowerCase().endsWith('.edu');

    // Generate email confirmation token
    const emailConfirmToken = uuidv4();

    // Create user — password goes into passwordHash, pre-save hook hashes it
    const user = await User.create({
      name,
      email,
      passwordHash:       password, // pre-save hook hashes this
      isVerifiedStudent,
      emailConfirmToken,
      emailConfirmExpiry: new Date(Date.now() + VERIFY_LINK_TTL_MS),
      agreedToRulesAt: new Date(), // registerRules rejects the request unless agreedToRules is true
      // Auto-promote if email matches ADMIN_EMAIL env
      role: email.toLowerCase() === process.env.ADMIN_EMAIL?.toLowerCase()
        ? 'admin'
        : 'user',
    });

    // Send verification email (don't block response on failure)
    try {
      await sendVerificationEmail(user.email, name, emailConfirmToken);
    } catch (emailErr) {
      console.error('Verification email failed:', emailErr.message);
      // Don't fail registration if email fails — log and continue
    }

    return successResponse(
      res,
      {
        message: 'Account created! Check your email to verify your account.',
      },
      'Registration successful',
      201
    );
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── GET /api/auth/verify/:token ───────────────────────────────────────────────
const verifyEmail = async (req, res) => {
  try {
    const { token } = req.params;

    const user = await User.findOne({
      emailConfirmToken: String(token),
      // Accounts created before expiry existed have no emailConfirmExpiry
      $or: [
        { emailConfirmExpiry: { $gt: new Date() } },
        { emailConfirmExpiry: null },
      ],
    }).select('+emailConfirmToken +emailConfirmExpiry');

    if (!user) {
      if (wantsHtml(req)) {
        return res.status(400).send(renderMessagePage({
          heading: 'Link expired',
          message: 'This verification link is invalid or has already been used. Try registering again or requesting a new link from the app.',
          isError: true,
        }));
      }
      return errorResponse(res, 'Invalid or expired verification link', 400);
    }

    user.isEmailConfirmed  = true;
    user.emailConfirmToken  = undefined; // clear token after use
    user.emailConfirmExpiry = undefined;
    await user.save();

    // Generate JWT so user is logged in immediately after verification
    const jwt = generateToken(user);

    if (wantsHtml(req)) {
      return res.send(renderMessagePage({
        heading: 'Email verified! 🎉',
        message: 'Your KnightMarket account is ready. Head back to the app and log in.',
      }));
    }

    return successResponse(
      res,
      { token: jwt, user: user.toPublicProfile() },
      'Email verified! Welcome to KnightMarket.'
    );
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/auth/login ──────────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Select passwordHash explicitly (hidden by default)
    const user = await User.findOne({ email }).select(
      '+passwordHash +isEmailConfirmed +isBlocked'
    );

    if (!user) {
      // Generic message — don't reveal whether email exists
      return errorResponse(res, 'Invalid email or password', 401);
    }

    if (user.isBlocked) {
      return errorResponse(res, 'Your account has been suspended', 403);
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return errorResponse(res, 'Invalid email or password', 401);
    }

    if (!user.isEmailConfirmed) {
      return errorResponse(
        res,
        'Please verify your email first. Check your inbox for the verification link.',
        403
      );
    }

    user.lastActiveAt = new Date();
    await user.save();

    const token = generateToken(user);

    return successResponse(
      res,
      { token, user: user.toPublicProfile() },
      `Welcome back, ${user.name}!`
    );
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── GET /api/auth/me ──────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('favorites');
    return successResponse(res, user.toPublicProfile());
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── PUT /api/auth/me ──────────────────────────────────────────────────────────
const updateMe = async (req, res) => {
  try {
    const { name, classYear, emailPriceDrop } = req.body;
    const updates = {};
    if (name && name.trim()) updates.name = name.trim();
    if (classYear !== undefined) updates.classYear = String(classYear).trim();
    if (emailPriceDrop !== undefined) updates.emailPriceDrop = emailPriceDrop === true || emailPriceDrop === 'true';
    const user = await User.findByIdAndUpdate(req.user._id, updates, { returnDocument: 'after' }).populate('favorites');
    return successResponse(res, { user: user.toPublicProfile() });
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/auth/me/avatar ──────────────────────────────────────────────────
// Multipart field "avatar" — uploaded to Cloudinary by the uploadAvatar middleware
const uploadMyAvatar = async (req, res) => {
  try {
    if (!req.file) return errorResponse(res, 'Choose an image to upload', 400);
    // The document as it was before this update tells us the photo being replaced
    const before = await User.findByIdAndUpdate(
      req.user._id,
      { avatarUrl: req.file.path, hasSeenPhotoPrompt: true },
      { returnDocument: 'before', projection: { avatarUrl: 1 } }
    );
    res.locals.uploadsSaved = true;

    // The old photo is no longer shown anywhere; destroyImages never throws
    if (before?.avatarUrl && before.avatarUrl !== req.file.path) destroyImages([before.avatarUrl]);

    const user = await User.findById(req.user._id).populate('favorites');
    return successResponse(res, { user: user.toPublicProfile() }, 'Profile photo updated');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/auth/me/photo-prompt-seen ───────────────────────────────────────
const markPhotoPromptSeen = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { hasSeenPhotoPrompt: true });
    return successResponse(res, null, 'OK');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/auth/forgot-password ───────────────────────────────────────────
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email });

    // Always return success — don't reveal if email is registered
    if (!user) {
      return successResponse(
        res,
        null,
        'If an account with that email exists, a reset link has been sent.'
      );
    }

    const resetToken  = uuidv4();
    const resetExpiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    user.passwordResetToken  = resetToken;
    user.passwordResetExpiry = resetExpiry;
    await user.save();

    try {
      await sendPasswordResetEmail(user.email, user.name, resetToken);
    } catch (emailErr) {
      console.error('Reset email failed:', emailErr.message);
    }

    return successResponse(
      res,
      null,
      'If an account with that email exists, a reset link has been sent.'
    );
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── GET /api/auth/reset-password/:token ───────────────────────────────────────
// Renders the form the "Reset My Password" email link opens.
const showResetPasswordForm = (req, res) => {
  res.send(renderResetPasswordForm({ token: req.params.token }));
};

// ── POST /api/auth/reset-password/:token ─────────────────────────────────────
const resetPassword = async (req, res) => {
  try {
    const { token }    = req.params;
    const { password } = req.body;

    const user = await User.findOne({
      passwordResetToken:  String(token),
      passwordResetExpiry: { $gt: new Date() }, // not expired
    }).select('+passwordResetToken +passwordResetExpiry');

    if (!user) {
      if (wantsHtml(req)) {
        return res.status(400).send(renderMessagePage({
          heading: 'Link expired',
          message: 'This reset link is invalid or has expired. Request a new one from the app.',
          isError: true,
        }));
      }
      return errorResponse(res, 'Reset link is invalid or has expired', 400);
    }

    user.passwordHash        = password; // pre-save hook re-hashes
    user.passwordResetToken  = undefined;
    user.passwordResetExpiry = undefined;
    // Sign out every existing session — whoever had the old password loses access
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    // Drop live chat connections opened with the old tokens too
    req.app.get('io')?.in(`user:${user._id}`).disconnectSockets(true);

    if (wantsHtml(req)) {
      return res.send(renderMessagePage({
        heading: 'Password reset! 🎉',
        message: 'Head back to the KnightMarket app and log in with your new password.',
      }));
    }

    return successResponse(res, null, 'Password reset successful — please log in.');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/auth/resend-verification ───────────────────────────────────────
const resendVerification = async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email }).select('+emailConfirmToken +isEmailConfirmed');

    if (!user || user.isEmailConfirmed) {
      // Don't reveal account status
      return successResponse(res, null, 'If your email is pending verification, a new link has been sent.');
    }

    // Generate fresh token
    user.emailConfirmToken  = uuidv4();
    user.emailConfirmExpiry = new Date(Date.now() + VERIFY_LINK_TTL_MS);
    await user.save();

    try {
      await sendVerificationEmail(user.email, user.name, user.emailConfirmToken);
    } catch (emailErr) {
      console.error('Verification email failed:', emailErr.message);
      return errorResponse(res, 'Could not send the email right now — try again later', 503);
    }

    return successResponse(res, null, 'Verification email resent. Check your inbox.');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── DELETE /api/auth/me ───────────────────────────────────────────────────────
// In-app account deletion (App Store 5.1.1(v) / Google Play requirement).
// Requires the current password, then permanently removes the account and
// everything tied to it — see utils/accountCleanup.js.
const deleteMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) return errorResponse(res, 'User not found', 404);

    if (user.role === 'admin') {
      return errorResponse(res, 'Admin accounts must be removed by another admin', 403);
    }

    const isMatch = await user.comparePassword(req.body.password || '');
    // 400, not 401: the session is fine, and the app signs out on any 401
    if (!isMatch) return errorResponse(res, 'Incorrect password', 400);

    await deleteUserAccount(user._id);
    return successResponse(res, null, 'Your account and all of its data have been deleted.');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

module.exports = {
  deleteMe,
  updateMe,
  uploadMyAvatar,
  markPhotoPromptSeen,
  register,
  verifyEmail,
  login,
  getMe,
  forgotPassword,
  showResetPasswordForm,
  resetPassword,
  resendVerification,
};
