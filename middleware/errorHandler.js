/**
 * Central Error Handler Middleware for KuchAur API
 * Formats Mongoose ValidationErrors, CastErrors, Duplicate Key Errors,
 * and generic exceptions into user-friendly responses for the frontend.
 */
const errorHandler = (err, req, res, next) => {
  let statusCode = res.statusCode >= 400 ? res.statusCode : 500;
  let message = err.message || 'Internal Server Error';
  let errors = null;

  // 1. Mongoose Validation Error (Schema limits, required fields, enums)
  if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    const errorList = Object.values(err.errors).map((val) => val.message);
    message = errorList[0] || 'Validation error';
    errors = errorList;
  }
  // 2. Mongoose Invalid ObjectId / CastError
  else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid format for field '${err.path}'`;
  }
  // 3. MongoDB Duplicate Key (E11000)
  else if (err.code === 11000) {
    statusCode = 400;
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    message = `A record with this ${field} already exists.`;
  }
  // 4. Mongoose validation error string embedded in message
  else if (typeof message === 'string' && (message.includes('validation failed') || message.includes('Validation failed'))) {
    statusCode = 400;
    const parts = message.split(/validation failed:?/i);
    if (parts[1]) {
      const fieldMsgs = parts[1].split(',').map((s) => {
        const colonIdx = s.indexOf(':');
        return (colonIdx !== -1 ? s.slice(colonIdx + 1) : s).trim();
      });
      message = fieldMsgs[0] || message;
      errors = fieldMsgs;
    }
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(errors && errors.length > 1 ? { errors } : {}),
    ...(process.env.NODE_ENV === 'development' ? { stack: err.stack } : {})
  });
};

module.exports = errorHandler;
