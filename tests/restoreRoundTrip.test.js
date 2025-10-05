process.env.RIDE_ARCHIVE_ENABLED = 'true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN = '9999';
// Ensure housekeeping picks up env flags (module-level constants) BEFORE we import it.
delete require.cache[require.resolve('../services/housekeeping')];

const mongoose = require('mongoose');
const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { restoreArchivedRide } = require('../services/restore');
const { runHousekeepingCycle } = require('../services/housekeeping');

function daysAgo(days){ return new Date(Date.now() - days*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); });

it('archives then restores a completed ride preserving salient fields', async () => {
  const riderId = new mongoose.Types.ObjectId();
  const ride = await Ride.create({
    rider: riderId,
    pickup: { type:'Point', coordinates:[1,2] },
    dropoff:{ type:'Point', coordinates:[1.01,2.01] },
    status:'completed',
    fare: 1825,
    completedAt: daysAgo(95)
  });
  // Move updatedAt old enough for archival
  await Ride.collection.updateOne({ _id: ride._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const gone = await Ride.findById(ride._id);
  expect(gone).toBeNull();
  const archived = await ArchivedRide.findOne({ rideId: ride._id });
  expect(archived).toBeTruthy();
  expect(archived.data.fare).toBe(1825);
  const restoreResult = await restoreArchivedRide(ride._id.toString());
  expect(restoreResult).toBeTruthy();
  const restored = await Ride.findById(ride._id);
  expect(restored).toBeTruthy();
  expect(restored.fare).toBe(1825);
  expect(restored.rider.toString()).toBe(riderId.toString());
  expect(restored.status).toBe('completed');
  // Ensure restoredAt added
  expect(restored.restoredAt).toBeTruthy();
});

it('restore returns conflict if ride already active', async () => {
  const riderId = new mongoose.Types.ObjectId();
  const ride = await Ride.create({
    rider: riderId,
    pickup: { type:'Point', coordinates:[5,6] },
    dropoff:{ type:'Point', coordinates:[5.01,6.01] },
    status:'completed'
  });
  // Simulate archived copy exists while active ride still present (no archival yet) by creating archive doc directly
  await ArchivedRide.create({ rideId: ride._id, archivedAt: new Date(), status: 'completed', updatedAt: new Date(), data: (await Ride.findById(ride._id).lean()) });
  const result = await restoreArchivedRide(ride._id.toString());
  expect(result).toBeTruthy();
  expect(result.conflict).toBe(true);
});
