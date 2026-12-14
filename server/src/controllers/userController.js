const mongoose = require('mongoose');
const User     = require('../models/User');
const Listing  = require('../models/Listing');
const Thread   = require('../models/Thread');
const { successResponse, errorResponse } = require('../utils/response');

// ── GET /api/users/:id ────────────────────────────────────────────────────────
// Public seller profile: safe profile fields, completed-sale count, and the
// seller's currently active listings.
const getPublicProfile = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return errorResponse(res, 'User not found', 404);
    }
    const user = await User.findById(req.params.id);
    if (!user || user.isBlocked) return errorResponse(res, 'User not found', 404);

    const [listings, ownedIds] = await Promise.all([
      Listing.find({ owner: user._id, status: 'active' })
        .sort({ createdAt: -1 })
        .populate('owner', 'name isVerifiedStudent ratingAvg ratingCount avatarUrl')
        .lean(),
      Listing.find({ owner: user._id }).distinct('_id'),
    ]);

    // A sale = an exchange both sides marked complete on one of their listings
    const salesCount = await Thread.countDocuments({
      listing:         { $in: ownedIds },
      'meetup.status': 'completed',
    });

    const isBlocked = req.user
      ? (req.user.blockedUsers || []).map(String).includes(String(user._id))
      : false;

    return successResponse(res, {
      profile: { ...user.toSellerProfile(), salesCount, isBlocked },
      listings,
    });
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── GET /api/users/me/blocked ─────────────────────────────────────────────────
const getBlockedUsers = async (req, res) => {
  try {
    const me = await User.findById(req.user._id)
      .populate('blockedUsers', 'name avatarUrl isVerifiedStudent');
    const users = (me.blockedUsers || []).map((u) => ({
      _id:               u._id,
      name:              u.name,
      avatarUrl:         u.avatarUrl,
      isVerifiedStudent: u.isVerifiedStudent,
    }));
    return successResponse(res, { users });
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── POST /api/users/:id/block ─────────────────────────────────────────────────
// Hides the user's listings from me, stops new conversations either way, and
// blocks every existing conversation between us (Thread.blockedBy).
const blockUser = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return errorResponse(res, 'User not found', 404);
    }
    if (String(req.params.id) === String(req.user._id)) {
      return errorResponse(res, "You can't block yourself", 400);
    }
    const target = await User.findById(req.params.id).select('_id role');
    if (!target) return errorResponse(res, 'User not found', 404);
    if (target.role === 'admin') {
      return errorResponse(res, "KnightMarket staff can't be blocked", 400);
    }

    await User.updateOne({ _id: req.user._id }, { $addToSet: { blockedUsers: target._id } });
    // Only threads I hadn't already blocked by hand are marked as coming
    // from this user block, so unblocking can undo exactly those
    await Thread.updateMany(
      { participants: { $all: [req.user._id, target._id] }, blockedBy: { $ne: req.user._id } },
      { $addToSet: { blockedBy: req.user._id, blockedByUserBlock: req.user._id } }
    );

    return successResponse(res, { blocked: true }, 'User blocked');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

// ── DELETE /api/users/:id/block ───────────────────────────────────────────────
const unblockUser = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return errorResponse(res, 'User not found', 404);
    }
    await User.updateOne({ _id: req.user._id }, { $pull: { blockedUsers: req.params.id } });
    await Thread.updateMany(
      { participants: { $all: [req.user._id, req.params.id] }, blockedByUserBlock: req.user._id },
      { $pull: { blockedBy: req.user._id, blockedByUserBlock: req.user._id } }
    );
    return successResponse(res, { blocked: false }, 'User unblocked');
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

module.exports = { getPublicProfile, getBlockedUsers, blockUser, unblockUser };
