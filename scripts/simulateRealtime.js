// Simulation script: creates a rider + driver (if not existing), registers sockets, sends a ride request
require('../env');
const mongoose = require('mongoose');
const { io } = require('socket.io-client');
const fetch = require('node-fetch');

const User = require('../models/User');
const Driver = require('../models/Driver');

const API_BASE = process.env.SIM_API_BASE || 'http://localhost:5000';
const MONGO_URI = process.env.MONGODB_URI;

(async () => {
  await mongoose.connect(MONGO_URI);

  // Ensure rider & driver via API signup (to get JWT)
  let rider = await User.findOne();
  if (!rider) rider = await User.create({ name: 'Sim Rider', phone: '1000000000', paymentMethods: ['card'] });
  let driver = await Driver.findOne();
  if (!driver) driver = await Driver.create({ name: 'Sim Driver', phone: '2000000000', productTypes: ['standard'], location: { type: 'Point', coordinates: [3.3792, 6.5244] }, rating: 4.9, isAvailable: true });
  else { driver.isAvailable = true; await driver.save(); }
  const riderToken = require('../middleware/auth').signToken({ sub: rider._id.toString(), role: 'rider' });
  const driverToken = require('../middleware/auth').signToken({ sub: driver._id.toString(), role: 'driver' });
  console.log('Rider ID:', rider._id.toString(), 'Driver ID:', driver._id.toString());

  // Connect sockets
  const driverSocket = io(API_BASE, { transports: ['websocket'] });
  const riderSocket = io(API_BASE, { transports: ['websocket'] });

  driverSocket.on('connect', () => {
    driverSocket.emit('register_driver', { driverId: driver._id.toString() });
  });
  riderSocket.on('connect', () => {
    riderSocket.emit('register_rider', { riderId: rider._id.toString() });
  });

  driverSocket.on('ride_request', (payload) => {
    console.log('[Driver] Received ride_request (offer cascade):', payload);
    // Auto-accept first offer after delay
    setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/rides/${payload.rideId}/accept`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + driverToken }
        });
        console.log('[Driver] Accept response status', res.status);
      } catch (e) {
        console.error('Accept error', e.message);
      }
    }, 1500);
  });

  riderSocket.on('ride_status', (payload) => {
    console.log('[Rider] Ride status update:', payload);
  });

  // Fire ride request after sockets ready
  setTimeout(async () => {
    console.log('Posting ride request...');
  const res = await fetch(`${API_BASE}/api/v1/rides/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + riderToken },
      body: JSON.stringify({ pickup: { lat: 6.5244, lng: 3.3792 }, dropoff: { lat: 6.5280, lng: 3.3800 }, productType: 'standard' })
    });
    const json = await res.json();
    console.log('Ride request response:', json);
  }, 2000);

  // Exit after some time
  setTimeout(() => {
    console.log('Simulation complete. Closing.');
    driverSocket.close();
    riderSocket.close();
    mongoose.disconnect();
  }, 15000);
})();
