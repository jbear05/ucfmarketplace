const User        = require('../models/User');
const Listing     = require('../models/Listing');
const Thread      = require('../models/Thread');
const Message     = require('../models/Message');
const Rating      = require('../models/Rating');
const SavedSearch = require('../models/SavedSearch');
const Report      = require('../models/Report');
const { destroyImages } = require('./cloudinaryAssets');

/**
 * Recomputes the denormalized ratingAvg / ratingCount on the given users
 * (used after ratings they received are removed).
 */
const recomputeRatingSummaries = async (userIds) => {
  for (const id of userIds) {
    const [summary] = await Rating.aggregate([
      { $match: { toUser: id } },
      { $group: { _id: null, avg: { $avg: '$score' }, count: { $sum: 1 } } },
    ]);
    await User.updateOne(
      { _id: id },
      {
        ratingAvg:   summary ? Math.round(summary.avg * 10) / 10 : 0,
        ratingCount: summary ? summary.count : 0,
      }
    );
  }
};

/**
 * Permanently deletes a user and everything that belongs to them:
 * listings (and their Cloudinary images), avatar, conversations and their
 * messages, ratings given and received, saved searches, reports they filed,
 * and references other users hold to them (favorites, block lists).
 *
 * Used by both in-app self-deletion (DELETE /api/auth/me) and admin delete
 * (DELETE /api/admin/users/:id) so the two can never drift apart.
 */
const deleteUserAccount = async (userId) => {
  const user = await User.findById(userId);
  if (!user) return false;

  // ── Listings + images ──────────────────────────────────────────────────────
  const listings   = await Listing.find({ owner: user._id }).select('_id images').lean();
  const listingIds = listings.map((l) => l._id);
  const imageUrls  = listings.flatMap((l) => l.images || []);
  if (user.avatarUrl) imageUrls.push(user.avatarUrl);
  await destroyImages(imageUrls);

  if (listingIds.length) {
    await User.updateMany(
      { favorites: { $in: listingIds } },
      { $pull: { favorites: { $in: listingIds } } }
    );
    await Listing.deleteMany({ _id: { $in: listingIds } });
  }

  // ── Conversations ──────────────────────────────────────────────────────────
  // Every thread the user took part in goes, with all of its messages. The
  // other participant loses that conversation too — it can't continue
  // without the account on the other side, and it holds the deleted user's
  // messages.
  const threadIds = await Thread.find({ participants: user._id }).distinct('_id');
  if (threadIds.length) {
    await Message.deleteMany({ thread: { $in: threadIds } });
    await Thread.deleteMany({ _id: { $in: threadIds } });
  }
  // Messages the user sent anywhere else (defensive — should be none left)
  await Message.deleteMany({ sender: user._id });

  // ── Ratings ────────────────────────────────────────────────────────────────
  const ratedUserIds = await Rating.find({ fromUser: user._id }).distinct('toUser');
  await Rating.deleteMany({ $or: [{ fromUser: user._id }, { toUser: user._id }] });
  await recomputeRatingSummaries(ratedUserIds.filter((id) => String(id) !== String(user._id)));

  // ── Everything else ────────────────────────────────────────────────────────
  await SavedSearch.deleteMany({ user: user._id });
  await Report.deleteMany({ reporter: user._id });
  // Reports about this user or their listings stay for the moderation record,
  // but are closed since there's nothing left to act on.
  await Report.updateMany(
    { reportedUser: user._id, status: 'open' },
    { status: 'resolved', adminNote: 'Account deleted', resolvedAt: new Date() }
  );
  await User.updateMany({ blockedUsers: user._id }, { $pull: { blockedUsers: user._id } });

  await user.deleteOne();
  return true;
};

module.exports = { deleteUserAccount, recomputeRatingSummaries };
