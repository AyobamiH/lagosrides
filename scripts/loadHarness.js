#!/usr/bin/env node
// Concurrency load harness
// Scenarios: pricingQuote, rideRequest, driverLocation, paymentLifecycle
// Config via env or CLI args:
//   --duration=60000 --concurrency=20 --scenarios=pricingQuote,rideRequest
// Requires a running server at BASE_URL (default http://localhost:5000)

const fetch = require('node-fetch');
const { signToken } = require('../middleware/auth');
const mongoose = require('mongoose');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Ride = require('../models/Ride');
require('../env');

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';

function parseArgs() {
  const out = { duration: 60000, concurrency: 20, scenarios: ['pricingQuote','rideRequest','driverLocation'], reportInterval: 5000 };
  process.argv.slice(2).forEach(a => {
    const [k,v] = a.replace(/^--/,'').split('=');
    if (k === 'duration') out.duration = parseInt(v,10);
    if (k === 'concurrency') out.concurrency = parseInt(v,10);
    if (k === 'scenarios') out.scenarios = v.split(',');
    if (k === 'reportInterval') out.reportInterval = parseInt(v,10);
  });
  return out;
}

const stats = { total:0, errors:0, scenario:{} };
function record(scn, ok) {
  stats.total++; stats.scenario[scn] = stats.scenario[scn] || { ok:0, err:0 };
  if (ok) stats.scenario[scn].ok++; else { stats.scenario[scn].err++; stats.errors++; }
}

async function ensureActors() {
  const user = await User.findOne() || await User.create({ name:'LoadUser', phone:'+19990000001', paymentMethods:['card'] });
  const driver = await Driver.findOne() || await Driver.create({ name:'LoadDriver', phone:'+19990000002', isAvailable:true, location:{ type:'Point', coordinates:[0,0] } });
  return { user, driver };
}

function riderToken(user) { return 'Bearer ' + signToken({ sub:user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] }); }
function driverToken(driver) { return 'Bearer ' + signToken({ sub:driver._id.toString(), role:'driver', scopes:['ride:lifecycle','driver:position:update'] }); }

async function scenarioPricingQuote(ctx) {
  try {
    const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat:6.55, lng:3.35 };
    const res = await fetch(BASE_URL + '/api/pricing/quote', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pickup, dropoff, productType:'standard' })});
    record('pricingQuote', res.ok);
  } catch { record('pricingQuote', false); }
}

async function scenarioRideRequest(ctx) {
  try {
    const pickup = { lat: 6.5, lng: 3.3 }; const dropoff = { lat:6.55, lng:3.35 };
    const q = await fetch(BASE_URL + '/api/pricing/quote', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pickup, dropoff })});
    const qb = await q.json();
    const rt = riderToken(ctx.user);
    const rr = await fetch(BASE_URL + '/api/v1/ride/request', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: rt }, body: JSON.stringify({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId: qb.quoteId, quotePayload: qb.payload, quoteSignature: qb.signature }) });
    record('rideRequest', rr.status === 201 || rr.status === 200);
  } catch { record('rideRequest', false); }
}

async function scenarioDriverLocation(ctx) {
  try {
    const dt = driverToken(ctx.driver);
    const lat = 6.4 + Math.random()*0.2; const lng = 3.2 + Math.random()*0.2;
    const r = await fetch(BASE_URL + '/api/driver/location', { method:'PATCH', headers:{ 'Content-Type':'application/json', Authorization: dt }, body: JSON.stringify({ lat, lng }) });
    record('driverLocation', r.ok);
  } catch { record('driverLocation', false); }
}

async function scenarioPaymentLifecycle(ctx) {
  try {
    const pickup = { lat: 6.45, lng: 3.31 }; const dropoff = { lat:6.52, lng:3.4 };
    const rt = riderToken(ctx.user);
    const rq = await fetch(BASE_URL + '/api/pricing/quote', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pickup, dropoff })});
    const qb = await rq.json();
    const rr = await fetch(BASE_URL + '/api/v1/ride/request', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: rt }, body: JSON.stringify({ pickup, dropoff, productType:'standard', paymentMethod:'card', quoteId: qb.quoteId, quotePayload: qb.payload, quoteSignature: qb.signature }) });
    const rrb = await rr.json();
    if (!rrb.rideId) { record('paymentLifecycle', false); return; }
    const payInit = await fetch(BASE_URL + '/api/v1/payments', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: rt }, body: JSON.stringify({ rideId: rrb.rideId, method:'card', amount: 500, currency:'USD' }) });
    if (!payInit.ok) { record('paymentLifecycle', false); return; }
    const payBody = await payInit.json();
    const cap = await fetch(BASE_URL + `/api/v1/payments/${payBody.paymentId}/capture`, { method:'POST', headers:{ 'Content-Type':'application/json', Authorization: rt }, body: JSON.stringify({ amount: 500 }) });
    record('paymentLifecycle', cap.ok);
  } catch { record('paymentLifecycle', false); }
}

const scenarioFns = { pricingQuote: scenarioPricingQuote, rideRequest: scenarioRideRequest, driverLocation: scenarioDriverLocation, paymentLifecycle: scenarioPaymentLifecycle };

async function main() {
  const args = parseArgs();
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/ride_hailing');
  const actors = await ensureActors();
  const start = Date.now();
  let stopped = false;
  setTimeout(() => { stopped = true; }, args.duration).unref();
  // reporters
  const rep = setInterval(() => {
    const elapsed = Date.now() - start;
    process.stdout.write(`\n[load] elapsed=${elapsed}ms total=${stats.total} errors=${stats.errors} ` + Object.entries(stats.scenario).map(([k,v])=>`${k}:${v.ok}/${v.err}`).join(' ') + '\n');
  }, args.reportInterval);
  rep.unref();

  async function worker(id) {
    while(!stopped) {
      for (const s of args.scenarios) {
        const fn = scenarioFns[s];
        if (fn) await fn(actors);
      }
    }
  }
  await Promise.all(Array.from({ length: args.concurrency }, (_,i)=>worker(i)));
  clearInterval(rep);
  console.log('[load] complete', JSON.stringify(stats, null, 2));
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(e => { console.error('Load harness error', e); process.exit(1); });
}
