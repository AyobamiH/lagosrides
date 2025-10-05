require('../env');
const mongoose = require('mongoose');
const { io } = require('socket.io-client');
const fetch = require('node-fetch');
const User = require('../models/User');
const Driver = require('../models/Driver');
const { signToken } = require('../middleware/auth');

const API_BASE = process.env.SIM_API_BASE || 'http://localhost:5000';
const MONGO_URI = process.env.MONGODB_URI;

(async () => {
  await mongoose.connect(MONGO_URI);
  let rider = await User.findOne();
  if (!rider) rider = await User.create({ name: 'Cascade Rider', phone: '9000000000' });
  // Create multiple drivers around same spot
  const coords = [3.3792, 6.5244];
  const drivers = [];
  for (let i=0;i<3;i++) {
    let d = await Driver.findOne({ phone: '300000000' + i });
    if (!d) d = await Driver.create({ name: 'Cascade D'+i, phone: '300000000'+i, productTypes:['standard'], location: { type: 'Point', coordinates: [coords[0] + i*0.00005, coords[1] + i*0.00005] }, isAvailable: true });
    else { d.isAvailable = true; await d.save(); }
    drivers.push(d);
  }
  console.log('Drivers:', drivers.map(d=>d._id.toString()));

  // Tokens
  const riderToken = signToken({ sub: rider._id.toString(), role: 'rider' });
  const driverSockets = drivers.map(d => io(API_BASE, { transports:['websocket'] }));
  driverSockets.forEach((s, idx) => {
    s.on('connect', () => s.emit('register_driver', { driverId: drivers[idx]._id.toString() }));
    s.on('ride_request', (payload) => {
      console.log('[Driver'+idx+'] offer', payload.expiresAt);
      // Only driver 2 (index 1) accepts after decline by driver 0
      if (idx === 0) {
        // Decline after short delay by doing nothing (expiry) or explicit decline
        setTimeout(async ()=>{
          await fetch(`${API_BASE}/api/v1/rides/${payload.rideId}/decline`, { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: 'Bearer '+ signToken({ sub: drivers[idx]._id.toString(), role: 'driver' }) } });
        }, 500);
      } else if (idx === 1) {
        setTimeout(async ()=>{
          await fetch(`${API_BASE}/api/v1/rides/${payload.rideId}/accept`, { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: 'Bearer '+ signToken({ sub: drivers[idx]._id.toString(), role: 'driver' }) } });
        }, 1200);
      }
    });
    s.on('ride_status', (p)=> console.log('[Driver'+idx+'] status', p.status));
  });

  const riderSocket = io(API_BASE, { transports:['websocket'] });
  riderSocket.on('connect', ()=> riderSocket.emit('register_rider', { riderId: rider._id.toString() }));
  riderSocket.on('ride_status', p => console.log('[Rider] status', p.status));

  setTimeout(async () => {
    console.log('Requesting ride for cascade test...');
  const res = await fetch(`${API_BASE}/api/v1/rides/request`, {
      method: 'POST',
      headers: { 'Content-Type':'application/json', Authorization: 'Bearer '+ riderToken },
      body: JSON.stringify({ pickup: { lat: coords[1], lng: coords[0] }, dropoff: { lat: coords[1]+0.01, lng: coords[0]+0.01 }, productType: 'standard' })
    });
    console.log('Initial response', await res.json());
  }, 1500);

  setTimeout(()=>{ console.log('Cascade simulation done'); driverSockets.forEach(s=>s.close()); riderSocket.close(); mongoose.disconnect(); }, 20000);
})();
