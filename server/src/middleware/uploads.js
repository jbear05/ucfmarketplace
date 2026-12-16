const { destroyImages } = require('../utils/cloudinaryAssets');

const IMAGES_PER_DAY = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
// ponytail: counts live in this process's memory and reset on restart; keep them in Mongo if the API ever runs on several instances
const imagesToday = new Map(); // user id -> { count, resetAt }

const filesOf = (req) => [...(req.files || []), ...(req.file ? [req.file] : [])];

/**
 * Uploads go straight to Cloudinary, so each user may store 100 images a day.
 * Checked before the upload; a request's images are counted when it responds.
 * Only multipart requests can carry files, so the check skips the rest (the
 * mobile app sends every listing edit as multipart, but those without new
 * photos add nothing to the count). Runs after `protect`.
 */
const limitUploads = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();

  const now = Date.now();
  const key = String(req.user._id);
  let today = imagesToday.get(key);
  if (!today || today.resetAt <= now) {
    today = { count: 0, resetAt: now + DAY_MS };
    imagesToday.set(key, today);
  }
  if (today.count >= IMAGES_PER_DAY) {
    return res.status(429).json({ success: false, message: 'Daily photo limit reached — try again tomorrow' });
  }
  res.locals.uploadBudget = today;
  next();
};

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
    const files = filesOf(req);
    // Stored images count against the day's budget even if deleted again
    if (res.locals.uploadBudget) res.locals.uploadBudget.count += files.length;
    if (files.length > 0 && res.statusCode >= 400 && !res.locals.uploadsSaved) {
      destroyImages(files.map((f) => f.path));
    }
    return end.apply(this, args);
  };
  next();
};

// Put between `protect` and the multer upload middleware
const guardUploads = [limitUploads, discardUploadsOnError];

module.exports = { guardUploads };
