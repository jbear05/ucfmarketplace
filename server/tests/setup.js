/**
 * Shared test setup: an in-memory MongoDB per test file, plus mocks for
 * everything that would reach the outside world (email, Cloudinary, logging).
 */
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

// Emails are recorded, never sent. Tests read tokens out of these calls.
jest.mock('../src/utils/email', () => ({
  sendVerificationEmail:       jest.fn().mockResolvedValue(undefined),
  sendPasswordResetEmail:      jest.fn().mockResolvedValue(undefined),
  sendListingExpiredEmail:     jest.fn().mockResolvedValue(undefined),
  sendPriceDropEmail:          jest.fn().mockResolvedValue(undefined),
  sendSavedSearchMatchesEmail: jest.fn().mockResolvedValue(undefined),
}));

// Uploads skip Cloudinary. A test passes image URLs in the X-Test-Images
// header (comma separated) and they arrive as req.files, like multer would.
jest.mock('../src/config/cloudinary', () => {
  const fakeUpload = {
    array: () => (req, _res, next) => {
      const raw = req.headers['x-test-images'];
      if (raw) req.files = raw.split(',').map((path) => ({ path }));
      next();
    },
    single: () => (req, _res, next) => {
      const raw = req.headers['x-test-images'];
      if (raw) req.file = { path: raw.split(',')[0] };
      next();
    },
  };
  return {
    cloudinary: { uploader: { destroy: jest.fn().mockResolvedValue({ result: 'ok' }) } },
    uploadListingImages: fakeUpload,
    uploadAvatar: fakeUpload,
  };
});

// Keep test output readable
jest.mock('morgan', () => () => (_req, _res, next) => next());

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  // MongoDB driver 7.6+ loads `os` with a dynamic import, which Jest rejects
  // ("Missing required sub-document 'driver'"). Hand it the module directly.
  // Upstream: NODE-7832, typegoose/mongodb-memory-server#1026.
  await mongoose.connect(mongo.getUri(), { runtimeAdapters: { os: require('os') } });
  // Build indexes (unique email, 2dsphere for "closest" sort, etc.)
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterEach(async () => {
  jest.clearAllMocks();
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});
