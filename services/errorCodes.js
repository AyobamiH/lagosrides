// Central registry for application error codes
// Each code: { http, message, description }
// Use createError(code, overrides?) to instantiate

const registry = {
  internal_error: { http: 500, message: 'Internal error', description: 'Unexpected server failure' },
  bad_request: { http: 400, message: 'Bad request', description: 'Validation failed or malformed request' },
  unauthorized: { http: 401, message: 'Unauthorized', description: 'Authentication required or failed' },
  forbidden: { http: 403, message: 'Forbidden', description: 'Not permitted for this resource' },
  not_found: { http: 404, message: 'Not found', description: 'Resource not found' },
  validation_failed: { http: 400, message: 'Validation failed', description: 'Input did not satisfy validation rules' },
  ride_not_found: { http: 404, message: 'Ride not found', description: 'Referenced ride id not found' },
  invalid_state: { http: 409, message: 'Invalid state', description: 'Operation not valid for current resource state' },
  invalid_amount: { http: 400, message: 'Invalid amount', description: 'Provided monetary amount invalid or out of bounds' },
  capture_exceeds_remaining: { http: 409, message: 'Capture exceeds remaining', description: 'Capture amount exceeds remaining uncaptured funds' },
  refund_exceeds_captured: { http: 409, message: 'Refund exceeds captured', description: 'Refund amount exceeds captured amount' },
  rate_limited: { http: 429, message: 'Rate limited', description: 'Request rejected due to rate limiting' },
  token_revoked: { http: 401, message: 'Token revoked', description: 'JTI was revoked prior to expiry' },
  conflict: { http: 409, message: 'Conflict', description: 'Resource already exists or unique constraint violated' },
  payment_method_required: { http: 402, message: 'Payment method required', description: 'Operation requires a saved payment method' },
  stateless_required_missing_payload: { http: 400, message: 'stateless_required_missing_payload', description: 'Stateless quote flow requires payload + signature' },
  invalid_quote_signature: { http: 400, message: 'invalid_quote_signature', description: 'Quote signature verification failed' },
  expired_quote: { http: 400, message: 'expired_quote', description: 'Quote has expired' },
  quote_mismatch: { http: 409, message: 'quote_mismatch', description: 'Quote geometry or productType mismatch' },
  quote_replay_detected: { http: 409, message: 'quote_replay_detected', description: 'Quote nonce replay detected' },
  invalid_quote_payload: { http: 400, message: 'invalid_quote_payload', description: 'Quote payload invalid under stateless-only mode' },
};

function createError(code, overrides = {}) {
  const def = registry[code] || registry.internal_error;
  const err = new Error(overrides.message || def.message);
  err.code = code;
  err.statusCode = overrides.http || def.http;
  if (overrides.details) err.details = overrides.details;
  if (overrides.publicMessage) err.publicMessage = overrides.publicMessage;
  return err;
}

module.exports = { registry, createError };