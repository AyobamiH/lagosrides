// Phase 3: SLO evaluation utilities.
// Existing: HTTP latency p95.
// Added: availability (success rate) & rudimentary error budget burn, plus ride assignment latency SLO example.
// Env thresholds:
//   HTTP_SLO_P95_MS (default 800)
//   HTTP_SLO_MIN_SUCCESS_RATE (default 0.995)
//   RIDE_ASSIGN_P95_TARGET_MS (optional, e.g. 12000)
// Derived metrics (metrics.js object):
//   http_request_p95_ms, http_slo_violations_total
//   http_availability_ratio, http_error_budget_remaining_ratio, http_error_budget_burn_total
//   ride_assign_p95_ms, ride_assign_slo_violations_total

const metrics = require('./metrics');

function estimateP95FromBuckets() {
  const b = metrics.http_request_duration_buckets;
  if (!b) return 0;
  // Buckets cumulative counts approximated via linear distribution inside bucket.
  const order = [ ['lt50',50], ['lt100',100], ['lt250',250], ['lt500',500], ['lt1000',1000], ['gte1000',1500] ];
  let total = 0; for (const [k] of order) total += Number(b[k]||0);
  if (!total) return 0;
  const targetIndex = Math.ceil(total * 0.95);
  let running = 0;
  for (const [k,upper] of order) {
  running += Number(b[k]||0);
    if (running >= targetIndex) return upper;
  }
  return order[order.length-1][1];
}

function evaluateHttpSlo() {
  try {
  const p95Raw = estimateP95FromBuckets();
  const p95 = Number(p95Raw) || 0;
  metrics.http_request_p95_ms = p95;
  const threshold = parseInt(process.env.HTTP_SLO_P95_MS||'800',10) || 800;
  if (p95 > threshold) metrics.http_slo_violations_total = (metrics.http_slo_violations_total||0)+1;
  // Availability & error budget (window: lifetime counters; for production use rolling window)
  const total = metrics.http_requests_total || 0;
  const errors = metrics.http_requests_errors_total || 0;
  if (total > 0) {
    const success = total - errors;
    const ratio = success / total;
    metrics.http_availability_ratio = ratio;
    const target = parseFloat(process.env.HTTP_SLO_MIN_SUCCESS_RATE || '0.995');
    const errorBudget = 1 - target; // allowed error fraction
    const consumed = errors / total;
    const remaining = Math.max(0, (errorBudget - consumed)) / errorBudget;
    metrics.http_error_budget_remaining_ratio = Number.isFinite(remaining) ? remaining : 0;
    if (ratio < target) metrics.http_error_budget_burn_total = (metrics.http_error_budget_burn_total||0)+1;
  }
  // Ride assignment latency p95 (time from ride create to accepted) approximated by offer_accept latency + match latency arrays.
  try {
    const oa = metrics.offer_accept_latency_ms || [];
    if (oa.length) {
      const sorted = [...oa].sort((a,b)=>a-b);
      const p95Idx = Math.min(sorted.length-1, Math.floor(0.95*(sorted.length-1)));
      const rideAssignP95 = sorted[p95Idx];
      metrics.ride_assign_p95_ms = rideAssignP95;
      const assignTarget = parseInt(process.env.RIDE_ASSIGN_P95_TARGET_MS || '0',10) || null;
      if (assignTarget && rideAssignP95 > assignTarget) metrics.ride_assign_slo_violations_total = (metrics.ride_assign_slo_violations_total||0)+1;
    }
  } catch(_) {}
  } catch(_) {}
}

let intervalHandle = null; let leaderStop = null;
function startSloEvaluator() {
  if (intervalHandle || leaderStop) return; // idempotent
  const every = parseInt(process.env.HTTP_SLO_EVAL_INTERVAL_MS||'60000',10);
  try {
    const { startLeaderLoop } = require('./leaderElection');
    leaderStop = startLeaderLoop('http_slo_eval', evaluateHttpSlo, every, { leaseTtlMs: every * 2 });
  } catch (e) {
    intervalHandle = setInterval(evaluateHttpSlo, every); intervalHandle.unref?.();
  }
}
function stopSloEvaluator() { if (intervalHandle) clearInterval(intervalHandle); intervalHandle = null; if (leaderStop) { try { leaderStop(); } catch(_){} leaderStop = null; } }

module.exports = { startSloEvaluator, stopSloEvaluator, evaluateHttpSlo };
