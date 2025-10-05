// End-to-end offer flow simulator: driver socket + rider request
require('../env');
const fetch = require('node-fetch');
const { io } = require('socket.io-client');

const BASE = process.env.SIM_API_BASE || 'http://localhost:5000';

async function jsonFetch(url, opts={}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json', ...(opts.headers||{}) }, ...opts });
  const text = await res.text();
  let data = {}; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, headers: res.headers, data };
}

(async () => {
  // 1) Create rider and driver via API signup (unique phone numbers per run)
  const riderPhone = '+234810' + Math.floor(1000000 + Math.random()*8999999);
  const driverPhone = '+234811' + Math.floor(1000000 + Math.random()*8999999);
  console.log('Signing up rider:', riderPhone);
  const riderRes = await jsonFetch(`${BASE}/api/v1/users/signup`, { method: 'POST', body: JSON.stringify({ name:'Sim Rider', phone: riderPhone, password: 'testpassword' }) });
  if (!riderRes.ok) { console.error('Rider signup failed', riderRes.status, riderRes.data); process.exit(1); }
  const riderToken = riderRes.data.token || riderRes.data.accessToken;

  console.log('Signing up driver:', driverPhone);
  const driverRes = await jsonFetch(`${BASE}/api/v1/drivers/signup`, { method: 'POST', body: JSON.stringify({ name:'Sim Driver', phone: driverPhone, password: 'testpassword' }) });
  if (!driverRes.ok) { console.error('Driver signup failed', driverRes.status, driverRes.data); process.exit(1); }
  const driverToken = driverRes.data.accessToken || driverRes.data.token;

  // 2) Connect driver socket
  console.log('Connecting driver socket...');
  const sock = io(BASE, { transports: ['websocket','polling'], auth: { token: driverToken }, reconnection: false });
  sock.on('connect', () => console.log('[socket] connected', sock.id));
  sock.on('connect_error', (e) => console.error('[socket] connect_error', e.message));
  sock.on('registered', (p) => console.log('[socket] registered', p));
  sock.on('ride_request', (p) => console.log('[socket] ride_request', p));
  sock.on('ride_status', (p) => console.log('[socket] ride_status', p));

  // 3) Update driver location near Lagos so discovery can find them
  const loc = { lat: 6.5244, lng: 3.3792 };
  console.log('Updating driver location...', loc);
  const locRes = await jsonFetch(`${BASE}/api/v1/drivers/location`, { method:'PATCH', headers:{ Authorization: `Bearer ${driverToken}` }, body: JSON.stringify(loc) });
  if (!locRes.ok) { console.error('Location update failed', locRes.status, locRes.data); process.exit(1); }

  // 4) Post rider ride request around same coordinates
  console.log('Posting ride request...');
  const rideReq = await jsonFetch(`${BASE}/api/v1/rides/request`, { method:'POST', headers: { Authorization: `Bearer ${riderToken}` }, body: JSON.stringify({ pickup: loc, dropoff: { lat: 6.5280, lng: 3.3800 }, productType: 'standard' }) });
  console.log('Ride request response', rideReq.status, rideReq.data);
  if (!rideReq.ok) process.exit(1);

  // Wait for a few seconds to receive offer
  await new Promise(res => setTimeout(res, 8000));
  sock.close();
  console.log('Done.');
})();
