const express = require('express');
const router  = express.Router();
const { protect, optionalAuth } = require('../middleware/auth');
const { checkObjectId } = require('../middleware/validateId');
const {
  getPublicProfile,
  getBlockedUsers,
  blockUser,
  unblockUser,
} = require('../controllers/userController');

router.param('id', checkObjectId);

// Must come before /:id
router.get('/me/blocked', protect, getBlockedUsers);

router.get(   '/:id',       optionalAuth, getPublicProfile);
router.post(  '/:id/block', protect,      blockUser);
router.delete('/:id/block', protect,      unblockUser);

module.exports = router;
