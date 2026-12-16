const rateLimit = require('express-rate-limit');
const { destroyImages } = require('../utils/cloudinaryAssets');

/**
 * Each upload request can store up to 10 images in Cloudinary, so each user
 * gets 30 of them a day (at most 300 images). Only multipart requests can carry
 * files, so text-only edits aren't counted. Runs after `protect`, before the upload.
 */
const limitUploads = rateLimit({
  windowMs:        24 * 60 * 60 * 1000,
  max:             30,
  standardHeaders: true,
  legacyHeaders:   false,
  skip:            (req) => !req.is('multipart/form-data'),
  keyGenerator:    (req) => String(req.user._id),
  message:         { success: false, message: 'Daily upload limit reached — try again tomorrow' },
});

/**
 * Images reach Cloudinary before the request is validated. When the request
 * ends in an error, delete what it uploaded so nothing is stored that no
 * listing or profile points to. A handler that has saved the uploads sets
 * res.locals.uploadsSaved, so a later error never deletes images in use.
 *
 * Decided when the handler sends its response (res.end), not when the socket
 * closes: a client that hangs up early would otherwise skip the cleanup.
 */
const discardUploadsOnError = (req, res, next) => {
  const end = res.end;
  res.end = function endAndDiscard(...args) {
    res.end = end;
    if (res.statusCode >= 400 && !res.locals.uploadsSaved) {
      const files = [...(req.files || []), ...(req.file ? [req.file] : [])];
      if (files.length > 0) destroyImages(files.map((f) => f.path));
    }
    return end.apply(this, args);
  };
  next();
};

// Put between `protect` and the multer upload middleware
const guardUploads = [limitUploads, discardUploadsOnError];

module.exports = { guardUploads };
