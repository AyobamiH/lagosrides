// Central error handler producing consistent JSON structure
// Format: { error: { code, message, details?, traceId? } }
module.exports = function errorHandler(err, req, res, _next) { // eslint-disable-line
  const status = err.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const code = err.code || (status === 400 ? 'bad_request' : (status === 401 ? 'unauthorized' : (status === 403 ? 'forbidden' : (status === 404 ? 'not_found' : 'internal_error'))));
  const base = {
    code,
    message: status === 500 && process.env.NODE_ENV === 'production' ? 'Internal error' : (err.publicMessage || err.message || code)
  };
  if (err.details) base.details = err.details;
  try {
    const { getContext } = require('../services/requestContext');
    const ctx = getContext(); if (ctx?.requestId) base.traceId = ctx.requestId;
  } catch(_) {}
  if (status >= 500) {
    try { require('../services/logger').error('unhandled_error', { code, stack: err.stack, route: req.originalUrl, status }); } catch(_) {
      // eslint-disable-next-line no-console
      console.error('[error-fallback]', code, err.stack);
    }
  } else if (status >= 400) {
    try { require('../services/logger').warn('request_error', { code, route: req.originalUrl, status }); } catch(_) {}
  }
  // Backward compatibility: legacy tests expect top-level error string and details array
  // Legacy tests expected body.error to equal the error code (or specific message for some 402 cases).
  let legacyError = base.code;
  if (base.code === 'payment_method_required') legacyError = 'No card on file for selected payment method';
  if (base.code === 'internal_error') legacyError = 'Internal server error';
  const legacy = { error: legacyError, code: base.code };
  if (base.details) legacy.details = base.details;
  legacy.message = base.message;
  res.status(status).json({ ...legacy, structured: base });
};