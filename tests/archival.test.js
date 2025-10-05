// Set env BEFORE requiring housekeeping so config constants pick up desired values.
process.env.RIDE_ARCHIVE_ENABLED = 'true';
// Make expire threshold large so our synthetic test ride (created minutes ago) is not expired first.
process.env.RIDE_EXPIRE_THRESHOLD_MIN = '9999';

const mongoose = require('mongoose');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { initDb, dropData, closeDb } = require('./testDb');
const { runHousekeepingCycle } = require('../services/housekeeping');

jest.setTimeout(15000);

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

function daysAgo(days){ return new Date(Date.now() - days*86400000); }

it('archives completed rides whose updatedAt is older than retention window', async () => {
  const ride = await Ride.create({
    rider: new mongoose.Types.ObjectId(),
    pickup: { type:'Point', coordinates:[3.3,6.5] },
    dropoff:{ type:'Point', coordinates:[3.31,6.51] },
    status:'completed'
  });
  // Directly manipulate updatedAt far in the past using raw collection update to avoid timestamps rewrite
  await Ride.collection.updateOne({ _id: ride._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const primary = await Ride.findById(ride._id);
  const archived = await ArchivedRide.findOne({ rideId: ride._id });
  expect(primary).toBeNull();
  expect(archived).toBeTruthy();
  expect(archived.data.status).toBe('completed');
});

it('does NOT archive recent completed ride (updatedAt within retention)', async () => {
  const ride = await Ride.create({
    rider: new mongoose.Types.ObjectId(),
    pickup: { type:'Point', coordinates:[4.3,7.5] },
    dropoff:{ type:'Point', coordinates:[4.31,7.51] },
    status:'completed'
  });
  // Leave updatedAt as now (well within 90-day retention)
  await runHousekeepingCycle();
  const primary = await Ride.findById(ride._id);
  const archived = await ArchivedRide.findOne({ rideId: ride._id });
  expect(primary).not.toBeNull();
  expect(archived).toBeNull();
});
