/**
 * Consistent API response format.
 * Every route uses these helpers so the frontend always knows what to expect.
 *
 * Success: { success: true, data: {...}, message?: "..." }
 * Error:   { success: false, message: "...", errors?: [...] }
 */

const successResponse = (res, data, message = 'Success', statusCode = 200) => {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
};

const errorResponse = (res, message = 'Server error', statusCode = 500, errors = null) => {
  // Controllers pass err.message straight through on unexpected failures —
  // outside development, never send internal error details (DB, Cloudinary,
  // etc.) to clients. Log them instead.
  // Details are only shown in local development (NODE_ENV unset or 'development').
  const showDetails = !process.env.NODE_ENV || process.env.NODE_ENV === 'development';
  if (statusCode >= 500 && !showDetails) {
    if (message !== 'Server error') console.error(`[ERROR ${statusCode}]`, message);
    message = 'Server error';
    errors  = null;
  }
  const payload = { success: false, message };
  if (errors) payload.errors = errors;
  return res.status(statusCode).json(payload);
};

module.exports = { successResponse, errorResponse };
