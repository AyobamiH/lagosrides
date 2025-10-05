// Internal endpoint protection middleware
// Uses X-Internal-Key header compared against INTERNAL_API_KEY env var.
// If no key configured and NODE_ENV is production, access is denied.

function internalAuth(req, res, next) {
  const expected = process.env.INTERNAL_API_KEY;
  if (!expected) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'internal_access_disabled' });
    }
    // In non-production without key we allow for convenience.
    return next();
  }
  const provided = req.headers['x-internal-key'];
  if (!provided || provided !== expected) {
    return res.status(401).json({ error: 'invalid_internal_key' });
  }
  return next();
}

module.exports = { internalAuth };