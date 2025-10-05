// Unified graceful shutdown registry + drain + resource cleanup.
const { beginDrain, isDraining } = require('./lifecycle');
const { clearAll: clearIntervals } = require('./intervalRegistry');
const callbacks = [];
let executed = false;
function registerShutdown(fn, label) { if (typeof fn === 'function') callbacks.push({ fn, label: label||fn.name||'anonymous' }); }
async function gracefulShutdown(reason='manual') {
  if (executed) return { already:true };
  executed = true; beginDrain();
  const results = [];
  // Built-in resources first (order: schedulers -> app resources -> external connections)
  try { clearIntervals(); results.push({ label:'intervals_cleared', ok:true }); } catch(e){ results.push({ label:'intervals_cleared', ok:false, error:e.message }); }
  for (const { fn, label } of callbacks) {
    const start = Date.now();
    try { const r = fn(); if (r && r.then) await r; results.push({ label, ok:true, ms: Date.now()-start }); }
    catch(e){ results.push({ label, ok:false, error:e.message, ms: Date.now()-start }); }
  }
  // External stores last (allow registered callbacks to still use them)
  try { const redis = require('./redisClient'); await redis.shutdown(); results.push({ label:'redis', ok:true }); } catch(e){ results.push({ label:'redis', ok:false, error:e.message }); }
  try { const mongoose = require('mongoose'); if (mongoose.connection.readyState === 1) { await mongoose.disconnect(); results.push({ label:'mongoose', ok:true }); } } catch(e){ results.push({ label:'mongoose', ok:false, error:e.message }); }
  return { reason, results, draining:isDraining() };
}
module.exports = { registerShutdown, gracefulShutdown };
