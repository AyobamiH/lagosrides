// Pre-test safety checks to prevent accidental destructive test runs.
// 1. Ensure not running with NODE_ENV=production.
// 2. Warn if using a Mongo DB name that looks non-test.
// 3. Offer guidance on switching to in-memory mode.

const REQUIRED_SUBSTR = 'test';

(async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('[pretestSafety] Refusing to run tests with NODE_ENV=production');
    process.exit(1);
  }

  const uri = process.env.MONGODB_URI || process.env.TEST_MONGO_URI;
  if (uri) {
    try {
      const dbName = extractDbName(uri);
      if (dbName && !dbName.toLowerCase().includes(REQUIRED_SUBSTR) && process.env.ALLOW_NON_TEST_DB_FOR_TESTS !== 'true') {
        console.error(`[pretestSafety] Database name "${dbName}" does not include "${REQUIRED_SUBSTR}". To override set ALLOW_NON_TEST_DB_FOR_TESTS=true.`);
        process.exit(1);
      }
    } catch (e) {
      console.warn('[pretestSafety] Could not parse DB name from URI – continuing.');
    }
  } else {
    console.log('[pretestSafety] No MONGODB_URI provided; tests will use in-memory if enabled.');
  }

  if (process.env.USE_IN_MEMORY_DB === 'true') {
    console.log('[pretestSafety] Forcing in-memory Mongo (mongodb-memory-server).');
  } else if (!uri) {
    console.log('[pretestSafety] Consider setting USE_IN_MEMORY_DB=true for fully isolated tests.');
  }
})();

function extractDbName(uri) {
  // mongodb://user:pass@host:port/dbName?params
  // mongodb+srv://host/dbName
  const noParams = uri.split('?')[0];
  const parts = noParams.split('/');
  return parts[parts.length - 1] || null;
}
