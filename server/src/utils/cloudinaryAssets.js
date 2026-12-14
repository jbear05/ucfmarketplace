const { cloudinary } = require('../config/cloudinary');

/**
 * Turns a Cloudinary delivery URL into its public id, e.g.
 *   https://res.cloudinary.com/demo/image/upload/v1712/knightmarket/listings/abc.jpg
 *   -> knightmarket/listings/abc
 * Returns null for anything that isn't one of our uploads (seed/demo images,
 * other hosts), so callers never destroy assets outside the knightmarket folder.
 */
const publicIdFromUrl = (url) => {
  if (typeof url !== 'string') return null;
  const match = url.match(/\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?(knightmarket\/[^?#]+?)(?:\.[a-z0-9]+)?(?:[?#].*)?$/i);
  return match ? match[1] : null;
};

/**
 * Best-effort delete of a list of Cloudinary URLs. Failures are logged, never
 * thrown — a stray image should not block deleting an account or listing.
 */
const destroyImages = async (urls = []) => {
  const ids = [...new Set(urls.map(publicIdFromUrl).filter(Boolean))];
  await Promise.all(ids.map(async (id) => {
    try {
      await cloudinary.uploader.destroy(id);
    } catch (err) {
      console.error(`Cloudinary destroy failed for ${id}:`, err.message);
    }
  }));
  return ids.length;
};

module.exports = { publicIdFromUrl, destroyImages };
