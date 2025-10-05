// PII Inventory utility: enumerates known PII-classified fields across models.
// This can be extended or auto-generated via schema introspection.

const inventory = [
  { model: 'User', field: 'name', category: 'direct_identifier' },
  { model: 'User', field: 'phone', category: 'direct_identifier' },
  { model: 'User', field: 'email', category: 'direct_identifier' },
  { model: 'User', field: 'passwordHash', category: 'credential' },
  { model: 'User', field: 'emailHash', category: 'pseudonymous' },
  { model: 'Driver', field: 'name', category: 'direct_identifier' },
  { model: 'Driver', field: 'phone', category: 'direct_identifier' },
  { model: 'Driver', field: 'passwordHash', category: 'credential' }
];

function list() { return inventory.slice(); }

module.exports = { list };