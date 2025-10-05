const { MongoMemoryServer } = require('mongodb-memory-server');
const fs = require('fs');

let instance;

module.exports = async () => {
  // If user provided a real Mongo URI and does not force in-memory, reuse it (skip download)
  if (process.env.MONGODB_URI && process.env.USE_IN_MEMORY_DB !== 'true') {
    // Basic safety: refuse obviously production-ish URIs unless override set
    if (/prod|production/i.test(process.env.MONGODB_URI) && process.env.ALLOW_PROD_DB_FOR_TESTS !== 'true') {
      throw new Error('Refusing to run tests against a production-looking MONGODB_URI. Set ALLOW_PROD_DB_FOR_TESTS=true to override (NOT recommended).');
    }
    process.env.TEST_MONGO_URI = process.env.MONGODB_URI;
    // Marker file still created for symmetry but notes external usage
    fs.writeFileSync(__dirname + '/.global-mongo-uri', 'external:' + process.env.MONGODB_URI, 'utf-8');
    // Lightweight notice so user understands no binary download occurs
    console.log('[globalSetup] Using provided MONGODB_URI for tests (no in-memory download).');
    return;
  }

  // Fallback: spin up in-memory server (first run triggers binary download)
  instance = await MongoMemoryServer.create();
  global.__MMS_INSTANCE__ = instance; // expose for teardown
  const uri = instance.getUri();
  fs.writeFileSync(__dirname + '/.global-mongo-uri', uri, 'utf-8');
  process.env.TEST_MONGO_URI = uri;
  console.log('[globalSetup] Started in-memory Mongo server for tests.');
};
