const express = require('express');
const router  = express.Router();
const { protect, optionalAuth } = require('../middleware/auth');
const {
  getPublicProfile,
  getBlockedUsers,
  blockUser,
  unblockUser,
} = require('../controllers/userController');

// Must come before /:id
router.get('/me/blocked', protect, getBlockedUsers);

router.get(   '/:id',       optionalAuth, getPublicProfile);
router.post(  '/:id/block', protect,      blockUser);
router.delete('/:id/block', protect,      unblockUser);

module.exports = router;
