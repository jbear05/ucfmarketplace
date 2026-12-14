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
 * messages, ratings given and received, saved searches, and references other
 * users hold to them (favorites, block lists). Reports filed by or about the
 * user are kept for moderation, with the user's id cleared.
 *
 * Used by both in-app self-deletion (DELETE /api/auth/me) and admin delete
 * (DELETE /api/admin/users/:id) so the two can never drift apart.
 */
const deleteUserAccount = async (userId) => {
  const user = await User.findById(userId);
  if (!user) return false;

  // ── Listings ───────────────────────────────────────────────────────────────
  // Image URLs are collected now but destroyed last: database rows go first,
  // so a failure part-way never leaves a live account with broken photos.
  const listings   = await Listing.find({ owner: user._id }).select('_id images').lean();
  const listingIds = listings.map((l) => l._id);
  const imageUrls  = listings.flatMap((l) => l.images || []);
  if (user.avatarUrl) imageUrls.push(user.avatarUrl);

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
  //
  // Exception: a completed exchange on someone else's listing is a sale on
  // that seller's public profile (salesCount counts these threads). Those
  // threads are kept, emptied, hidden from the other inbox, and stripped of
  // the deleted user.
  const threads = await Thread.find({ participants: user._id }).select('_id listing meetup.status').lean();
  const ownListingIds = new Set(listingIds.map(String));
  const keptSaleIds = threads
    .filter((t) => t.meetup?.status === 'completed' && t.listing && !ownListingIds.has(String(t.listing)))
    .map((t) => t._id);
  const threadIds = threads.map((t) => t._id);
  if (threadIds.length) {
    await Message.deleteMany({ thread: { $in: threadIds } });
    await Thread.deleteMany({ _id: { $in: threadIds, $nin: keptSaleIds } });
  }
  if (keptSaleIds.length) {
    const kept = await Thread.find({ _id: { $in: keptSaleIds } });
    for (const t of kept) {
      const others = t.participants.filter((id) => String(id) !== String(user._id));
      t.participants = others;
      t.deletedBy    = others;
      t.blockedBy    = [];
      t.blockedByUserBlock = [];
      t.lastMessage  = '';
      t.meetup.confirmedBy = t.meetup.confirmedBy.filter((id) => String(id) !== String(user._id));
      if (t.meetup.proposedBy && String(t.meetup.proposedBy) === String(user._id)) t.meetup.proposedBy = undefined;
      await t.save();
    }
  }
  // Messages the user sent anywhere else (defensive — should be none left)
  await Message.deleteMany({ sender: user._id });

  // ── Ratings ────────────────────────────────────────────────────────────────
  const ratedUserIds = await Rating.find({ fromUser: user._id }).distinct('toUser');
  await Rating.deleteMany({ $or: [{ fromUser: user._id }, { toUser: user._id }] });
  await recomputeRatingSummaries(ratedUserIds.filter((id) => String(id) !== String(user._id)));

  // ── Everything else ────────────────────────────────────────────────────────
  // Favorites this user gave to other people's listings
  if (user.favorites?.length) {
    await Listing.updateMany(
      { _id: { $in: user.favorites }, favoriteCount: { $gt: 0 } },
      { $inc: { favoriteCount: -1 } }
    );
  }
  await SavedSearch.deleteMany({ user: user._id });
  // Reports stay for the moderation record. Ones this user filed keep their
  // complaint with the reporter cleared; ones about this user are closed,
  // since there's nothing left to act on.
  await Report.updateMany({ reporter: user._id }, { $unset: { reporter: 1 } });
  await Report.updateMany(
    { reportedUser: user._id, status: 'open' },
    { status: 'dismissed', adminNote: 'Account deleted', resolvedAt: new Date() }
  );
  await Report.updateMany({ reportedUser: user._id }, { $unset: { reportedUser: 1 } });
  await User.updateMany({ blockedUsers: user._id }, { $pull: { blockedUsers: user._id } });
  await Thread.updateMany(
    { $or: [{ blockedBy: user._id }, { blockedByUserBlock: user._id }] },
    { $pull: { blockedBy: user._id, blockedByUserBlock: user._id } }
  );

  await user.deleteOne();

  // Best-effort, after everything else succeeded
  await destroyImages(imageUrls);
  return true;
};

module.exports = { deleteUserAccount, recomputeRatingSummaries };
