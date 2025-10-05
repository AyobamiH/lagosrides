// Centralized dotenv bootstrap so env vars are always loaded regardless of CWD
// Usage: require('./env') at the very top of any entry point or script
const path = require('path');

if (!process.env.__ENV_BOOTSTRAPPED) {
  const envPath = path.resolve(__dirname, '.env');
  try {
    require('dotenv').config({ path: envPath });
    process.env.__ENV_BOOTSTRAPPED = '1';
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[env] dotenv load skipped or failed:', e.message);
    }
  }
}

module.exports = {}; // explicit no-op export
