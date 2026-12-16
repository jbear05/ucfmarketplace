const express = require('express');
const router  = express.Router();

const {
  register,
  verifyEmail,
  login,
  getMe,
  updateMe,
  uploadMyAvatar,
  markPhotoPromptSeen,
  forgotPassword,
  showResetPasswordForm,
  resetPassword,
  resendVerification,
  deleteMe,
} = require('../controllers/authController');

const { protect } = require('../middleware/auth');
const { uploadAvatar } = require('../config/cloudinary');
const { guardUploads } = require('../middleware/uploads');
const {
  registerRules,
  updateMeRules,
  loginRules,
  forgotPasswordRules,
  resetPasswordRules,
  deleteAccountRules,
  validate,
} = require('../middleware/validate');

// Public routes
router.post('/register',             registerRules,      validate, register);
router.get( '/verify/:token',                                      verifyEmail);
router.post('/login',                loginRules,         validate, login);
router.post('/forgot-password',      forgotPasswordRules, validate, forgotPassword);
router.get( '/reset-password/:token',                                showResetPasswordForm);
router.post('/reset-password/:token', resetPasswordRules, validate, resetPassword);
router.post('/resend-verification',  forgotPasswordRules, validate, resendVerification);

// Protected routes
router.get('/me',  protect, getMe);
router.put('/me',  protect, updateMeRules, validate, updateMe);
router.delete('/me', protect, deleteAccountRules, validate, deleteMe);
router.post('/me/avatar',            protect, guardUploads(1), uploadAvatar.single('avatar'), uploadMyAvatar);
router.post('/me/photo-prompt-seen', protect, markPhotoPromptSeen);

module.exports = router;
