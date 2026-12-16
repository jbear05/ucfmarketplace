const { destroyImages } = require('../utils/cloudinaryAssets');

const IMAGES_PER_DAY = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
// ponytail: counts live in this process's memory and reset on restart; keep them in Mongo if the API ever runs on several instances
const imagesToday = new Map(); // user id -> { count, resetAt }

const filesOf = (req) => [...(req.files || []), ...(req.file ? [req.file] : [])];

/**
 * Uploads go straight to Cloudinary, so each user may store 100 images a day.
 * Before the upload starts, a request reserves the most it can store, so
 * requests running at the same time can't overshoot the budget and one that
 * never finishes stays counted; when it responds, what it didn't store is
 * given back. Only multipart requests can carry files, so the rest skip this
 * (the mobile app sends edits as multipart; edits without new photos use none
 * of the budget, but are refused once fewer than maxFiles images are left).
 * Runs after `protect`.
 */
const limitUploads = (maxFiles) => (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();

  const now = Date.now();
  const key = String(req.user._id);
  let today = imagesToday.get(key);
  if (!today || today.resetAt <= now) {
    today = { count: 0, resetAt: now + DAY_MS };
    imagesToday.set(key, today);
  }
  if (today.count + maxFiles > IMAGES_PER_DAY) {
    return res.status(429).json({ success: false, message: 'Daily photo limit reached — try again tomorrow' });
  }
  today.count += maxFiles;
  res.locals.uploadReservation = { today, reserved: maxFiles };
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
    // Give back what wasn't stored; stored images stay counted even if deleted
    // again. If the body never fully arrived (the client hung up), uploads still
    // in flight may have finished and left req.files already, so keep it all.
    const reservation = res.locals.uploadReservation;
    if (reservation && req.complete) reservation.today.count -= Math.max(0, reservation.reserved - files.length);
    if (files.length > 0 && res.statusCode >= 400 && !res.locals.uploadsSaved) {
      destroyImages(files.map((f) => f.path));
    }
    return end.apply(this, args);
  };
  next();
};

// Put between `protect` and the multer upload middleware; maxFiles is the
// most files that route's multer accepts
const guardUploads = (maxFiles) => [limitUploads(maxFiles), discardUploadsOnError];

module.exports = { guardUploads };
