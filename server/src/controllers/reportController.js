const mongoose = require('mongoose');
const Report   = require('../models/Report');
const Listing  = require('../models/Listing');
const User     = require('../models/User');
const { successResponse, errorResponse } = require('../utils/response');

// ── GET /api/reports/reasons ──────────────────────────────────────────────────
const getReasons = (_req, res) => successResponse(res, { reasons: Report.REASONS });

// ── POST /api/reports ─────────────────────────────────────────────────────────
// Body: { targetType: 'listing' | 'user', targetId, reason, details? }
const createReport = async (req, res) => {
  try {
    const { targetType, targetId, reason, details } = req.body;
    if (!mongoose.isValidObjectId(targetId)) {
      return errorResponse(res, 'Nothing to report', 404);
    }

    const doc = { reporter: req.user._id, targetType, reason, details };

    if (targetType === 'listing') {
      const listing = await Listing.findById(targetId).select('owner title images');
      if (!listing) return errorResponse(res, 'Listing not found', 404);
      doc.listing         = listing._id;
      doc.reportedUser    = listing.owner;
      doc.listingSnapshot = { title: listing.title, mainImage: listing.images?.[0] || '' };
    } else {
      const user = await User.findById(targetId).select('_id');
      if (!user) return errorResponse(res, 'User not found', 404);
      doc.reportedUser = user._id;
    }

    if (String(doc.reportedUser) === String(req.user._id)) {
      return errorResponse(res, "You can't report yourself", 400);
    }

    // One open report per reporter per target — a second tap just confirms
    const existing = await Report.findOne({
      reporter:     req.user._id,
      targetType,
      reportedUser: doc.reportedUser,
      ...(targetType === 'listing' ? { listing: doc.listing } : {}),
      status:       'open',
    });
    if (existing) {
      return successResponse(res, { reportId: existing._id }, 'You already reported this — our team is reviewing it.');
    }

    const report = await Report.create(doc);
    return successResponse(res, { reportId: report._id }, 'Thanks — our team will review this within 24 hours.', 201);
  } catch (err) {
    return errorResponse(res, err.message);
  }
};

module.exports = { getReasons, createReport };
