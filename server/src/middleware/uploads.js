const rateLimit = require('express-rate-limit');
const { destroyImages } = require('../utils/cloudinaryAssets');

/**
 * Each upload request can store up to 10 images in Cloudinary, so each user
 * gets 30 of them an hour. Runs after `protect`, before the upload itself.
 */
const limitUploads = rateLimit({
  windowMs:        60 * 60 * 1000,
  max:             30,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    (req) => String(req.user._id),
  message:         { success: false, message: 'Too many uploads — try again in an hour' },
});

/**
 * Images reach Cloudinary before the request is validated. When the request
 * ends in an error, delete what it uploaded so nothing is stored that no
 * listing or profile points to. A handler that has saved the uploads sets
 * res.locals.uploadsSaved, so a later error never deletes images in use.
 */
const discardUploadsOnError = (req, res, next) => {
  res.once('close', () => {
    if (res.statusCode < 400 || res.locals.uploadsSaved) return;
    const files = [...(req.files || []), ...(req.file ? [req.file] : [])];
    if (files.length > 0) destroyImages(files.map((f) => f.path));
  });
  next();
};

// Put between `protect` and the multer upload middleware
const guardUploads = [limitUploads, discardUploadsOnError];

module.exports = { guardUploads };
