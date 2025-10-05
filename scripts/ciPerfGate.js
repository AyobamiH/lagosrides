// CI performance gate: evaluate current in-memory metrics vs targets and exit non-zero on violation.
// Usage: node scripts/ciPerfGate.js (set PERF_CI_GATE=1 during perf test stage after running load simulation)
const metrics = require('../services/metrics');
function gate() {
  const offerP95Target = parseInt(process.env.OFFER_ACCEPT_P95_TARGET_MS||'0',10) || null;
  const matchP95Target = parseInt(process.env.MATCH_LATENCY_P95_TARGET_MS||'0',10) || null;
  const httpP95Target = parseInt(process.env.HTTP_SLO_P95_MS||'0',10) || null;
  const failures = [];
  if (offerP95Target && metrics.performance_baseline_offer_accept_p95_ms > offerP95Target) failures.push(`offerAcceptP95 ${metrics.performance_baseline_offer_accept_p95_ms} > ${offerP95Target}`);
  if (matchP95Target && metrics.performance_baseline_match_latency_p95_ms > matchP95Target) failures.push(`matchLatencyP95 ${metrics.performance_baseline_match_latency_p95_ms} > ${matchP95Target}`);
  if (httpP95Target && metrics.http_request_p95_ms > httpP95Target) failures.push(`httpP95 ${metrics.http_request_p95_ms} > ${httpP95Target}`);
  if (failures.length) {
    console.error('[perf-gate] FAIL', failures.join('; '));
    process.exit(2);
  } else {
    console.log('[perf-gate] PASS');
  }
}
if (require.main === module) gate();
module.exports = { gate };