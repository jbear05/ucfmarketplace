const mongoose = require('mongoose');

const REPORT_REASONS = [
  'Scam or fraud',
  'Prohibited item',
  'Offensive or inappropriate',
  'Harassment',
  'Spam',
  'Not a UCF student',
  'Other',
];

// A user's report of a listing or another user, reviewed by an admin from the
// dashboard. Required by the App Store / Play UGC rules alongside blocking.
const reportSchema = new mongoose.Schema(
  {
    // Null once the reporter deletes their account — the report itself stays
    reporter: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
    targetType: {
      type:     String,
      enum:     ['listing', 'user'],
      required: true,
    },
    // Set when targetType is 'listing'
    listing: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'Listing',
    },
    // The user being reported — for a listing report, its owner
    // Null once the reported user deletes their account
    reportedUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
    // Snapshot so the admin can still see what was reported after a delete
    listingSnapshot: {
      title:     String,
      mainImage: String,
    },
    reason: {
      type:     String,
      enum:     REPORT_REASONS,
      required: [true, 'Choose a reason'],
    },
    details: {
      type:      String,
      trim:      true,
      maxlength: [1000, 'Details cannot exceed 1000 characters'],
    },
    status: {
      type:    String,
      enum:    ['open', 'resolved', 'dismissed'],
      default: 'open',
    },
    adminNote: {
      type:      String,
      trim:      true,
      maxlength: [1000, 'Note cannot exceed 1000 characters'],
    },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
  },
  { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ reporter: 1, targetType: 1, listing: 1, reportedUser: 1, status: 1 });

reportSchema.statics.REASONS = REPORT_REASONS;

module.exports = mongoose.model('Report', reportSchema);
