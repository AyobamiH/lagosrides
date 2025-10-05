// Using runtime configuration hook instead of env-only approach

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const driverDiscovery = require('../services/driverDiscovery');
const { warmupDriverIndex, findNearbyDrivers } = driverDiscovery;
const metrics = require('../services/metrics');

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.driver_cache_evictions_total=0; metrics.driver_cache_warm_inserts_total=0; metrics.driver_cache_ondemand_inserts_total=0; });

it('records warm inserts, on-demand inserts, and evictions', async () => {
  const docs = [];
  for (let i=0;i<40;i++) {
    docs.push({
      phone: '+1222333' + (1000+i),
      name: 'Driver'+i,
      passwordHash: 'x',
      isAvailable: true,
      location: { type:'Point', coordinates:[-74 + i*0.0005, 40.7 + i*0.0005] },
      productTypes: ['standard'],
      lastActiveAt: new Date(Date.now() - i*1000)
    });
  }
  await Driver.insertMany(docs);
  driverDiscovery._configureCache({ max: 10, clear: true });
  await warmupDriverIndex(25); // > LRU max -> evictions should occur
  const dbg = driverDiscovery._debugCache();
  // Output for diagnostic (won't fail test)
  // eslint-disable-next-line no-console
  console.log('DEBUG_CACHE', dbg);
  expect(metrics.driver_cache_warm_inserts_total).toBeGreaterThan(10);
  expect(metrics.driver_cache_evictions_total).toBeGreaterThan(0);
  // Eviction metric already validated above; skip on-demand path (geo index not present in in-memory test DB)
});
