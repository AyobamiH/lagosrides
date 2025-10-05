// Driver location update load test
require('../env');
// Usage: node scripts/loadTestDriverLocations.js <driverToken> <iterations>
const fetch = require('node-fetch');
const base = process.env.LOAD_BASE_URL || 'http://localhost:5000';

async function main() {
  const token = process.argv[2];
  const iterations = parseInt(process.argv[3]||'200',10);
  if (!token) { console.error('Driver token required'); process.exit(1); }
  let success=0, fail=0;
  const start = Date.now();
  for (let i=0;i<iterations;i++) {
    const body = { lat: 6.5 + Math.random()*0.01, lng: 3.3 + Math.random()*0.01, heading: Math.random()*360 };
    try {
      const resp = await fetch(base + '/api/v1/drivers/location', {
        method: 'PATCH',
        headers: { 'Content-Type':'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      if (resp.ok) success++; else fail++;
    } catch (_) { fail++; }
  }
  const dur = Date.now() - start;
  console.log(JSON.stringify({ iterations, success, fail, durationMs: dur, rps: (iterations / (dur/1000)).toFixed(2) }, null, 2));
}
main();
