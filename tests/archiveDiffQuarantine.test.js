process.env.RIDE_ARCHIVE_ENABLED='true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN='9999';

delete require.cache[require.resolve('../services/housekeeping')];

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { runHousekeepingCycle } = require('../services/housekeeping');
const { diffArchivedRide, quarantineArchivedRide } = require('../services/archiveDiff');
const metrics = require('../services/metrics');

function daysAgo(d){ return new Date(Date.now()-d*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); });

it('computes diff and integrity state for archived ride', async () => {
  const r = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.02]}, status:'completed', fare:123 });
  await Ride.collection.updateOne({ _id: r._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const archived = await ArchivedRide.findOne({ rideId: r._id });
  archived.data.fare = 200; archived.markModified('data'); await archived.save(); // mutate to force mismatch
  const diff = await diffArchivedRide(r._id.toString());
  expect(diff).toBeTruthy();
  expect(diff.integrityOk).toBe(false);
  expect(diff.livePresent).toBe(false); // original removed
});

it('quarantines archived ride and increments metric', async () => {
  const r = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[1,1]}, dropoff:{ type:'Point', coordinates:[1.01,1.02]}, status:'completed' });
  await Ride.collection.updateOne({ _id: r._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const before = metrics.archive_quarantined_total || 0;
  const q = await quarantineArchivedRide(r._id.toString(), 'audit_mismatch');
  expect(q.quarantined).toBe(true);
  expect(metrics.archive_quarantined_total).toBe(before + 1);
  const again = await quarantineArchivedRide(r._id.toString(), 'another');
  expect(metrics.archive_quarantined_total).toBe(before + 1); // no double count
  expect(again.reason).toBe('audit_mismatch');
});
