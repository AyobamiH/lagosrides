#!/usr/bin/env node
require('../env');
// Simple load probe using autocannon-like loop (no external deps) issuing quotes & ride creation.
// For richer testing consider k6 script (see docs snippet below).
const request = require('node-fetch');

const BASE = process.env.LOAD_BASE_URL || 'http://localhost:5000';
const USERS = parseInt(process.env.LOAD_USERS||'10',10);
const DURATION_MS = parseInt(process.env.LOAD_DURATION_MS||'10000',10);
let running = true;
setTimeout(()=>{ running=false; }, DURATION_MS);

function randCoord() { return 6.4 + Math.random()*0.3; }

(async () => {
  const start = Date.now();
  let quotes=0, rides=0, errors=0;
  async function worker() {
    while (running) {
      const pickup = { lat: randCoord(), lng: 3.2+Math.random()*0.3 };
      const dropoff = { lat: randCoord(), lng: 3.2+Math.random()*0.3 };
      try {
        const qRes = await request(`${BASE}/api/pricing/quote`, { method:'POST', headers:{ 'content-type':'application/json' }, body: JSON.stringify({ pickup, dropoff, productType:'standard' }) });
        if (qRes.status !== 201) { errors++; continue; }
        const q = await qRes.json(); quotes++;
      } catch { errors++; }
    }
  }
  const workers = Array.from({length:USERS}, ()=>worker());
  await Promise.all(workers);
  const dur = Date.now()-start;
  console.log(JSON.stringify({ durationMs: dur, quotes, rides, errors, qps: (quotes/(dur/1000)).toFixed(2) }));
})();
