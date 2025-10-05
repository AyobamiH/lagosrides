const crypto = require('crypto');

// Basic E.164 normalization assumptions:
// - If number starts with +, keep digits only.
// - If starts with 0 and a DEFAULT_COUNTRY_CODE provided, replace leading 0 with +<countryCode>.
// - Else if plain digits and DEFAULT_COUNTRY_CODE provided, prepend +<countryCode>.
// This is simplistic; for production integrate libphonenumber.

function normalizePhone(raw) {
  if (!raw) return null;
  let p = String(raw).trim().replace(/[^0-9+]/g, '');
  const country = process.env.DEFAULT_COUNTRY_CODE || '234'; // Example default (Nigeria) – adjust as needed.
  if (p.startsWith('+')) {
    p = '+' + p.slice(1).replace(/[^0-9]/g,'');
  } else if (p.startsWith('00')) {
    p = '+' + p.slice(2);
  } else if (p.startsWith('0')) {
    p = '+' + country + p.slice(1);
  } else if (!p.startsWith('+')) {
    p = '+' + country + p;
  }
  // Reject if length unreasonable (<8 or >16 digits excluding +)
  const digits = p.slice(1);
  if (digits.length < 8 || digits.length > 16) return null;
  return p;
}

function hashEmail(email) {
  if (!email) return null;
  return crypto.createHash('sha256').update(email.toLowerCase()).digest('hex');
}

module.exports = { normalizePhone, hashEmail };