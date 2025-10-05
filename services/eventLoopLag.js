// Lightweight event loop lag sampler to expose rough latency (ms) for diagnostics.
const metrics = require('./metrics');
const { register } = require('./intervalRegistry');
let last = process.hrtime.bigint();
function sample() {
  const now = process.hrtime.bigint();
  const diffMs = Number(now - last)/1e6; // time since last tick
  // Expected ~1000ms interval; lag = diff - interval
  const lag = diffMs - 1000;
  metrics.event_loop_lag_last_ms = lag < 0 ? 0 : Math.round(lag);
  last = now;
}
const h = setInterval(sample, 1000);
h.unref?.();
register(h);
module.exports = { }; // metrics exported via metrics module