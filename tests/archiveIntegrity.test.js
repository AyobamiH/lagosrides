const mongoose = require('mongoose');
process.env.RIDE_ARCHIVE_ENABLED = 'true';
process.env.RIDE_EXPIRE_THRESHOLD_MIN = '9999';

delete require.cache[require.resolve('../services/housekeeping')];

const { initDb, dropData, closeDb } = require('./testDb');
const Ride = require('../models/Ride');
const ArchivedRide = require('../models/ArchivedRide');
const { runHousekeepingCycle } = require('../services/housekeeping');
const { restoreArchivedRide } = require('../services/restore');

function daysAgo(days){ return new Date(Date.now() - days*86400000); }

beforeAll(async ()=> { await initDb(); });
afterAll(async ()=> { await closeDb(); });
afterEach(async ()=> { await dropData(); });

it('archives ride with integrity hash (v2) including finalFare & adjustments then restores with integrityOk true', async () => {
  const ride = await Ride.create({ rider: new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[0,0]}, dropoff:{ type:'Point', coordinates:[0.01,0.02]}, status:'completed', fare: 500, finalFare: 550, adjustments:[{ type:'toll', amount:50, currency:'NGN' }] });
  await Ride.collection.updateOne({ _id: ride._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const archived = await ArchivedRide.findOne({ rideId: ride._id });
  expect(archived).toBeTruthy();
  expect(archived.integrityHash).toMatch(/^[a-f0-9]{64}$/);
  expect(archived.integrityVersion).toBe(2);
  expect(archived.data.finalFare).toBe(550);
  expect(Array.isArray(archived.data.adjustments)).toBe(true);
  // Restore
  const res = await restoreArchivedRide(ride._id.toString());
  expect(res.integrityOk).toBe(true);
});

it('detects integrity mismatch if archived snapshot tampered', async () => {
  const ride = await Ride.create({ rider: new mongoose.Types.ObjectId(), pickup:{ type:'Point', coordinates:[1,1]}, dropoff:{ type:'Point', coordinates:[1.01,1.02]}, status:'completed', fare:500 });
  await Ride.collection.updateOne({ _id: ride._id }, { $set: { updatedAt: daysAgo(95) } });
  await runHousekeepingCycle();
  const archived = await ArchivedRide.findOne({ rideId: ride._id });
  // Tamper stored data after hashing
  archived.data.fare = 999;
  archived.markModified('data');
  await archived.save();
  const res = await restoreArchivedRide(ride._id.toString());
  expect(res.integrityOk).toBe(false);
});
