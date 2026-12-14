/**
 * Startup environment check — runs before anything else in server.js so the
 * API refuses to boot with settings that would make it insecure or broken
 * (e.g. signing login tokens with an undefined secret).
 */

const REQUIRED = ['MONGODB_URI', 'JWT_SECRET', 'RESEND_API_KEY'];

// Missing these in production means broken uploads or email links that point
// at localhost — loud warning, but don't take the API down over it.
const RECOMMENDED_IN_PRODUCTION = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'SERVER_URL',
  'EMAIL_FROM',
];

const checkEnv = () => {
  // Jest sets its own config (in-memory DB, mocked email) in tests/setupEnv.js
  if (process.env.NODE_ENV === 'test') return;

  const isProduction = process.env.NODE_ENV === 'production';

  const missing = REQUIRED.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }

  if (isProduction) {
    if (process.env.JWT_SECRET.length < 32) {
      console.warn('⚠️  JWT_SECRET is shorter than 32 characters — use a long random value in production');
    }
    const absent = RECOMMENDED_IN_PRODUCTION.filter((key) => !process.env[key]);
    if (absent.length > 0) {
      console.warn(`⚠️  Production is missing: ${absent.join(', ')}`);
    }
  }
};

module.exports = { checkEnv };
