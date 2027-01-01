class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Throw from a service; `handle` turns it into a JSON reply. */
function fail(status, message, code) {
  throw Object.assign(new Error(message), { status, code });
}

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    const bad = error.name === 'ValidationError' || error.name === 'CastError';
    const status = error.status || (bad ? 400 : 500);
    if (status >= 500 && status !== 502) console.error(`[${req.method} ${req.originalUrl}]`, error);
    const message = error.name === 'ValidationError' ? Object.values(error.errors)[0]?.message : error.message;
    if (!res.headersSent) res.status(status).json({ success: false, message, ...(error.code && error.status ? { code: error.code } : {}) });
  }
};

module.exports = { HttpError, fail, handle };
