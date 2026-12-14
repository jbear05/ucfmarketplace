const mongoose = require('mongoose');
const { errorResponse } = require('../utils/response');

/**
 * Rejects malformed :id params with a 400 before they reach a controller.
 * Otherwise Mongoose throws a CastError, which controllers report as a 500.
 * Usage: router.param('id', checkObjectId)
 */
const checkObjectId = (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) return errorResponse(res, 'Invalid ID format', 400);
  next();
};

module.exports = { checkObjectId };
