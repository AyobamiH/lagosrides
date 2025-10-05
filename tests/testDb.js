const mongoose = require('mongoose');
const { stopAllCascades } = require('../services/offerCascade');
let mongoServer = null;
let creating = null;

async function initDb() {
  if (mongoose.connection.readyState === 1) return;
  // If global setup provided a URI (either real or in-memory) just connect.
  const preset = process.env.TEST_MONGO_URI;
  if (preset) {
    if (!preset.includes('localhost') && !preset.includes('127.0.0.1') && !preset.includes('mongodb://') ) {
      // Rough heuristic; don't block, just warn.
      console.warn('[testDb] Connecting to non-local Mongo URI for tests:', preset);
    }
    await mongoose.connect(preset);
    enforceDbNameSafety();
    return;
  }
  // Fallback (should not normally run once global setup is in place)
  if (creating) { await creating; return; }
  creating = (async () => {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongoServer = await MongoMemoryServer.create();
    const uri = mongoServer.getUri();
    await mongoose.connect(uri);
    enforceDbNameSafety();
  })();
  await creating;
}

function enforceDbNameSafety() {
  const dbName = mongoose.connection.name;
  if (!/test/i.test(dbName) && process.env.ALLOW_NON_TEST_DB_FOR_TESTS !== 'true') {
    console.error(`Refusing to run tests on a database whose name does not include 'test' (got: ${dbName}). Set ALLOW_NON_TEST_DB_FOR_TESTS=true to override.`);
    throw new Error('Unsafe DB name for tests');
  }
}

async function dropData() {
  if (mongoose.connection.readyState !== 1) return;
  enforceDbNameSafety();
  const collections = await mongoose.connection.db.collections();
  for (const c of collections) {
    await c.deleteMany({});
  }
}

async function closeDb() {
  // Stop any still running cascades (clears timers referencing DB)
  try { stopAllCascades(); } catch (_) {}
  try { const { stopAllDeliveryCascades } = require('../services/deliveryCascade'); stopAllDeliveryCascades(); } catch(_) {}
  if (mongoose.connection.readyState === 1) await mongoose.disconnect();
  // Only stop server if we created it (no global URI)
  if (mongoServer) await mongoServer.stop();
  mongoServer = null; creating = null;
}

// Silence large download progress logs after first line
const originalLog = console.log;
console.log = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('Downloading MongoDB')) return; // suppress
  originalLog(...args);
};

module.exports = { initDb, dropData, closeDb };
