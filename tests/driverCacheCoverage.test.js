const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Driver = require('../models/Driver');
const { warmupDriverIndex, findNearbyDrivers } = require('../services/driverDiscovery');
const metrics = require('../services/metrics');

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.driver_cache_warm_size=0; metrics.driver_cache_warm_capacity=0; });

it('updates warm cache coverage after warmup and discovery fetch', async () => {
  // Seed drivers
  const docs = [];
  for (let i=0;i<30;i++) {
    docs.push({
      phone: '+100000000' + (100+i),
      name: 'D'+i,
      passwordHash: 'x',
      isAvailable: true,
      location: { type:'Point', coordinates:[-73.9 + i*0.001, 40.7 + i*0.001] },
      productTypes: ['standard'],
      lastActiveAt: new Date(Date.now() - i*1000)
    });
  }
  await Driver.insertMany(docs);
  await warmupDriverIndex(20);
  expect(metrics.driver_cache_warm_size).toBeGreaterThan(0);
  expect(metrics.driver_cache_warm_capacity).toBeGreaterThan(0);
  const before = metrics.driver_cache_warm_size;
  // Force fetch new (simulate some not in warm cache by requesting many distinct drivers)
  await findNearbyDrivers([-73.9, 40.7], 'standard', 50, 25);
  expect(metrics.driver_cache_warm_size).toBeGreaterThanOrEqual(before);
});
