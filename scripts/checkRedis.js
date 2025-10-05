#!/usr/bin/env node
/**
 * Simple Redis connectivity + basic ops smoke test.
 */
require('../env');
const { createClient } = require('redis');
const url = process.env.REDIS_URL || 'redis://localhost:6379';
(async () => {
  const client = createClient({ url });
  client.on('error', e => console.error('redis_error', e.message));
  const start = Date.now();
  await client.connect();
  console.log('CONNECTED in', Date.now()-start, 'ms');
  const pong = await client.ping();
  console.log('PING:', pong);
  await client.geoAdd('test:geo', { longitude: 3.38, latitude: 6.52, member: 'driverA' });
  // node-redis v4: geoRadius signature requires a unit like 'm' or 'km'
  const near = await client.geoRadius('test:geo', { longitude: 3.38, latitude: 6.52 }, 500, 'm');
  console.log('GEO COUNT within 500m:', near.length);
  await client.quit();
  console.log('OK');
})().catch(e => { console.error('FAILED', e); process.exit(1); });
