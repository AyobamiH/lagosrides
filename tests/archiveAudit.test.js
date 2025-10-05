process.env.RIDE_ARCHIVE_ENABLED='true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN='9999';

delete require.cache[require.resolve('../services/housekeeping')];

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { runHousekeepingCycle } = require('../services/housekeeping');
const metrics = require('../services/metrics');
const { auditArchivedRides } = require('../services/archiveAudit');

function daysAgo(d){ return new Date(Date.now() - d*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.archive_audit_verified=0; metrics.archive_audit_mismatch=0; metrics.archive_audit_missing=0; });

it('audits archived rides and updates metrics', async () => {
  for (let i=0;i<5;i++) {
    const r = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[i,i]}, dropoff:{ type:'Point', coordinates:[i+0.01,i+0.02]}, status:'completed' });
    await Ride.collection.updateOne({ _id: r._id }, { $set: { updatedAt: daysAgo(95) } });
  }
  await runHousekeepingCycle();
  const result = await auditArchivedRides({ limit: 10 });
  expect(result.scanned).toBeGreaterThan(0);
  expect(metrics.archive_audit_verified + (metrics.archive_audit_mismatch||0) + (metrics.archive_audit_missing||0)).toBe(result.scanned);
});

it('flags tampered archived record as mismatch', async () => {
  const r = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.02]}, status:'completed', fare:100 });
  await Ride.collection.updateOne({ _id: r._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const arch = await ArchivedRide.findOne({ rideId: r._id });
  arch.data.fare = 500; arch.markModified('data'); await arch.save();
  const res = await auditArchivedRides({ limit: 5 });
  expect(res.mismatched + res.verified + res.missingHash).toBe(res.scanned);
  expect(metrics.archive_audit_mismatch).toBeGreaterThan(0);
});
