process.env.RIDE_ARCHIVE_ENABLED='true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN='9999';
process.env.NODE_ENV='test'; // ensure scheduler auto-start is skipped

delete require.cache[require.resolve('../services/housekeeping')];

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const { runHousekeepingCycle } = require('../services/housekeeping');
const metrics = require('../services/metrics');
const { runArchiveAuditOnce } = require('../services/archiveAuditScheduler');

function daysAgo(d){ return new Date(Date.now()-d*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.archive_audit_runs_total=0; metrics.archive_audit_errors_total=0; });

it('runArchiveAuditOnce updates run counters and timestamps', async () => {
  const r = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.02]}, status:'completed' });
  await Ride.collection.updateOne({ _id: r._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const before = metrics.archive_audit_runs_total || 0;
  const res = await runArchiveAuditOnce();
  expect(res.scanned).toBeGreaterThan(0);
  expect(metrics.archive_audit_runs_total).toBe(before + 1);
  expect(metrics.archive_audit_last_run_ts).toBeGreaterThan(0);
});
