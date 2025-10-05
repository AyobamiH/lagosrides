// Adaptive load shedding middleware based on event loop lag & optional queue pressure metrics.
// If lag exceeds thresholds, start rejecting non-idempotent write requests (POST/PUT/PATCH) with 503.
// Env:
//   LOAD_SHED_LAG_SOFT_MS (default 150)
//   LOAD_SHED_LAG_HARD_MS (default 400)
//   LOAD_SHED_PROB_AT_SOFT (default 0.25)
// Export: loadShedding()

module.exports = function loadShedding() {
  const soft = parseInt(process.env.LOAD_SHED_LAG_SOFT_MS || '150',10);
  const hard = parseInt(process.env.LOAD_SHED_LAG_HARD_MS || '400',10);
  const probSoft = parseFloat(process.env.LOAD_SHED_PROB_AT_SOFT || '0.25');
  return (req, res, next) => {
    try {
      const metrics = require('../services/metrics');
      const lag = metrics.event_loop_lag_last_ms || 0;
      if (lag < soft) return next();
      if (req.method === 'GET' || req.method === 'HEAD') return next(); // allow reads for diagnostics
      if (lag >= hard) {
        metrics.load_shed_hard_total = (metrics.load_shed_hard_total||0)+1;
        return res.status(503).json({ error: 'overloaded', lag_ms: lag });
      }
      if (Math.random() < probSoft) {
        metrics.load_shed_soft_total = (metrics.load_shed_soft_total||0)+1;
        return res.status(503).json({ error: 'degraded', lag_ms: lag });
      }
      return next();
    } catch(_) { return next(); }
  };
};