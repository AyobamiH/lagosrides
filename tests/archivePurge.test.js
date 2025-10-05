process.env.RIDE_ARCHIVE_ENABLED='true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN='9999';
process.env.RIDE_ARCHIVE_AFTER_DAYS='1'; // fast archive threshold for test
process.env.RIDE_ARCHIVE_PURGE_AFTER_DAYS='2';

delete require.cache[require.resolve('../services/housekeeping')];

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { runHousekeepingCycle } = require('../services/housekeeping');
const metrics = require('../services/metrics');

function daysAgo(d){ return new Date(Date.now()-d*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); metrics.housekeeping.purged=0; });

it('purges archived rides older than purge retention while keeping newer ones', async () => {
  // Create two rides that will be archived
  const r1 = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.02]}, status:'completed' });
  const r2 = await Ride.create({ rider:new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[1,1]}, dropoff:{ type:'Point', coordinates:[1.01,1.02]}, status:'completed' });
  // Force updatedAt old so both archive
  await Ride.collection.updateMany({ _id: { $in: [r1._id, r2._id] } }, { $set: { updatedAt: daysAgo(3) } });
  await runHousekeepingCycle(); // archives them
  let count = await ArchivedRide.countDocuments();
  expect(count).toBe(2);
  // Make only one appear older than purge cutoff by adjusting archivedAt
  const oldArch = await ArchivedRide.findOne({ rideId: r1._id });
  oldArch.archivedAt = daysAgo(5); oldArch.markModified('archivedAt'); await oldArch.save();
  await runHousekeepingCycle(); // should purge r1 archive only
  count = await ArchivedRide.countDocuments();
  expect(count).toBe(1);
  const remaining = await ArchivedRide.findOne({ rideId: r2._id });
  expect(remaining).toBeTruthy();
  expect(metrics.housekeeping.purged).toBe(1);
});
