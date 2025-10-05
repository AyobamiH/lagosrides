const fs = require('fs');
const mongoose = require('mongoose');

module.exports = async () => {
  // Attempt central graceful shutdown if present
  try { const { gracefulShutdown } = require('../services/shutdown'); await gracefulShutdown('jest_global_teardown'); } catch(_) {}
  try { require('../services/intervalRegistry').clearAll(); } catch(_) {}
  try { if (global.__MMS_INSTANCE__) { await global.__MMS_INSTANCE__.stop(); global.__MMS_INSTANCE__ = null; } } catch(_) {}
  try { const gw = require('../realtime/gateway'); if (gw && typeof gw.stop === 'function') gw.stop(); } catch(_) {}
  try { const { stopAllDeliveryCascades } = require('../services/deliveryCascade'); stopAllDeliveryCascades(); } catch(_) {}
  try { if (mongoose.connection.readyState === 1) await mongoose.disconnect(); } catch(_) {}
  const marker = __dirname + '/.global-mongo-uri';
  if (fs.existsSync(marker)) { try { fs.unlinkSync(marker); } catch(_) {} }
};
