// Simple ride request load generator
require('../env');
// Usage: node scripts/loadTestRides.js <riderToken> <iterations>
const fetch = require('node-fetch');
const base = process.env.LOAD_BASE_URL || 'http://localhost:5000';

async function main() {
  const token = process.argv[2];
  const iterations = parseInt(process.argv[3]||'100',10);
  if (!token) { console.error('Rider token required'); process.exit(1); }
  const pickup = { lat: 6.5, lng: 3.3 };
  const dropoff = { lat: 6.54, lng: 3.37 };
  const start = Date.now();
  let success = 0, fail = 0;
  for (let i=0;i<iterations;i++) {
    try {
      const resp = await fetch(base + '/api/v1/rides/request', {
        method: 'POST',
        headers: { 'Content-Type':'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ pickup, dropoff, productType:'standard', paymentMethod:'cash' })
      });
      if (resp.status === 201) success++; else fail++;
    } catch (_) { fail++; }
  }
  const dur = Date.now() - start;
  console.log(JSON.stringify({ iterations, success, fail, durationMs: dur, rps: (iterations / (dur/1000)).toFixed(2) }, null, 2));
}
main();
