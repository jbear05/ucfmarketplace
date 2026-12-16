const { rateLimit } = require('express-rate-limit');

/** The inbox an address delivers to: trimmed, lowercased, without a +tag. */
const emailAddressKey = (req) => req.body.email.trim().toLowerCase().replace(/\+[^@]*(?=@)/, '');

const hasEmail = (req) => typeof req.body?.email === 'string';

// 3 emails per inbox every 15 minutes, whatever IPs the requests come from,
// on top of the per-IP limits in server.js
const perInbox = (options) => rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             3,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    emailAddressKey,
  message:         { success: false, message: 'Too many emails requested for this address — try again in 15 minutes' },
  ...options,
});

// forgot-password and resend-verification
const emailPerAddressLimiter = perInbox({ skip: (req) => !hasEmail(req) });

// register sends a verification email to each new account; +tag variants are
// separate accounts that reach one inbox. Only successful sign-ups count.
// Skipped in tests, which register the same address many times.
const signupPerAddressLimiter = perInbox({
  skipFailedRequests: true,
  skip: (req) => process.env.NODE_ENV === 'test' || !hasEmail(req),
});

module.exports = { emailAddressKey, emailPerAddressLimiter, signupPerAddressLimiter };
