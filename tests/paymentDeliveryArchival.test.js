const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const Delivery = require('../models/Delivery');
const { initDb, closeDb, dropData } = require('./testDb');
const { runHousekeepingCycle } = require('../services/housekeeping');

// Enable archival flags for test
process.env.PAYMENT_ARCHIVE_ENABLED = 'true';
process.env.DELIVERY_ARCHIVE_ENABLED = 'true';
process.env.PAYMENT_ARCHIVE_AFTER_DAYS = '0';
process.env.DELIVERY_ARCHIVE_AFTER_DAYS = '0';

const ArchivedPayment = require('../models/ArchivedPayment');
const ArchivedDelivery = require('../models/ArchivedDelivery');

jest.setTimeout(15000);

describe('Payment & Delivery archival integration', () => {
  beforeAll(async () => { await initDb(); });
  afterEach(async () => { await dropData(); });
  afterAll(async () => { await closeDb(); });

  test('archives terminal payments and completed deliveries', async () => {
    const userId = new mongoose.Types.ObjectId();
    // Create terminal payment (failed) older than now (timestamps manual adjust after save if needed)
    const p = await Payment.create({ rideId: new mongoose.Types.ObjectId(), userId, method:'card', amount:500, status:'failed', currency:'NGN' });
    const d = await Delivery.create({ sender: userId, pickup:{ type:'Point', coordinates:[0,0] }, dropoff:{ type:'Point', coordinates:[0,1] }, packageType:'small', status:'delivered', completedAt: new Date(Date.now()-3600000) });
    // Force updatedAt artificially older by direct update
    await Payment.updateOne({_id:p._id}, { $set: { updatedAt: new Date(Date.now()-86400000) }});
    await Delivery.updateOne({_id:d._id}, { $set: { updatedAt: new Date(Date.now()-86400000) }});

    await runHousekeepingCycle();

    const ap = await ArchivedPayment.findOne({ paymentId: p._id });
    const ad = await ArchivedDelivery.findOne({ deliveryId: d._id });
    expect(ap).toBeTruthy();
    expect(ad).toBeTruthy();
  });
});
