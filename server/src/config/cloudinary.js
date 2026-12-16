const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const multer = require('multer');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Storage for listing images
const listingStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder:         'knightmarket/listings',
    allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
    transformation: [{ width: 1200, height: 800, crop: 'limit', quality: 'auto' }],
  },
});

// Storage for profile avatars
const avatarStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder:         'knightmarket/avatars',
    allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
    transformation: [{ width: 200, height: 200, crop: 'fill', quality: 'auto' }],
  },
});

// Text fields arrive in the same multipart body and are held in memory, so
// they're capped too (a description is at most 2,000 characters). The app
// sends plain field names; a bracketed one like `title[99999999]` would build
// an array that long in req.body, so brackets are refused.
const fieldLimits = { fields: 20, fieldSize: 16 * 1024, fieldNestingDepth: 0 };

const uploadListingImages = multer({
  storage: listingStorage,
  limits:  { fileSize: 5 * 1024 * 1024, files: 10, parts: 30, ...fieldLimits }, // 5MB per image
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'), false);
    }
  },
});

const uploadAvatar = multer({
  storage: avatarStorage,
  limits:  { fileSize: 5 * 1024 * 1024, files: 1, parts: 21, ...fieldLimits },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'), false);
    }
  },
});

module.exports = { cloudinary, uploadListingImages, uploadAvatar };
