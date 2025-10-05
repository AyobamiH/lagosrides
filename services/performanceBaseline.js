// Performance baseline evaluator (Phase 2). Consolidated implementation.
const fs = require('fs');
const path = require('path');
const metrics = require('./metrics');

let baselines = {
  offer_accept_p50_ms: 3000,
  match_latency_p50_ms: 1500,
  offer_accept_p95_ms: parseInt(process.env.OFFER_ACCEPT_P95_TARGET_MS||'0',10) || null,
  match_latency_p95_ms: parseInt(process.env.MATCH_LATENCY_P95_TARGET_MS||'0',10) || null
};

try {
  const file = path.join(__dirname, '..', 'config', 'performance-baselines.json');
  if (fs.existsSync(file)) {
    const parsed = JSON.parse(fs.readFileSync(file,'utf8'));
    baselines = { ...baselines, ...parsed };
  }
} catch(_) {}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a,b)=>a-b);
  const idx = Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)));
  return sorted[idx];
}

function evaluateOnce() {
  // Refresh dynamic p95 targets from env (allows runtime/test overrides)
  baselines.offer_accept_p95_ms = parseInt(process.env.OFFER_ACCEPT_P95_TARGET_MS||String(baselines.offer_accept_p95_ms||'0'),10) || baselines.offer_accept_p95_ms;
  baselines.match_latency_p95_ms = parseInt(process.env.MATCH_LATENCY_P95_TARGET_MS||String(baselines.match_latency_p95_ms||'0'),10) || baselines.match_latency_p95_ms;
  // compute current P50 metrics
  const p50OfferAccept = percentile(metrics.offer_accept_latency_ms, 0.50);
  const p50Match = percentile(metrics.time_to_first_offer_ms, 0.50);
  metrics.performance_baseline_offer_accept_p50_ms = p50OfferAccept;
  metrics.performance_baseline_offer_accept_p95_ms = percentile(metrics.offer_accept_latency_ms, 0.95);
  metrics.performance_baseline_offer_accept_p99_ms = percentile(metrics.offer_accept_latency_ms, 0.99);
  metrics.performance_baseline_match_latency_p50_ms = p50Match;
  metrics.performance_baseline_match_latency_p95_ms = percentile(metrics.time_to_first_offer_ms, 0.95);
  metrics.performance_baseline_match_latency_p99_ms = percentile(metrics.time_to_first_offer_ms, 0.99);
  metrics.performance_baseline_offer_accept_target_ms = baselines.offer_accept_p50_ms;
  metrics.performance_baseline_match_latency_target_ms = baselines.match_latency_p50_ms;
  if (baselines.offer_accept_p95_ms) metrics.performance_baseline_offer_accept_p95_target_ms = baselines.offer_accept_p95_ms;
  if (baselines.match_latency_p95_ms) metrics.performance_baseline_match_latency_p95_target_ms = baselines.match_latency_p95_ms;
  if (p50OfferAccept > baselines.offer_accept_p50_ms) metrics.performance_baseline_violations_total = (metrics.performance_baseline_violations_total||0) + 1;
  if (p50Match > baselines.match_latency_p50_ms) metrics.performance_baseline_violations_total = (metrics.performance_baseline_violations_total||0) + 1;
  if (baselines.offer_accept_p95_ms && metrics.performance_baseline_offer_accept_p95_ms > baselines.offer_accept_p95_ms) metrics.performance_baseline_p95_violations_total = (metrics.performance_baseline_p95_violations_total||0) + 1;
  if (baselines.match_latency_p95_ms && metrics.performance_baseline_match_latency_p95_ms > baselines.match_latency_p95_ms) metrics.performance_baseline_p95_violations_total = (metrics.performance_baseline_p95_violations_total||0) + 1;
  metrics.performance_baseline_last_eval_ts = Date.now();
}

let started = false;
function start() {
  if (started) return; started = true;
  const freqMs = parseInt(process.env.PERF_BASELINE_EVAL_INTERVAL_MS || '30000',10);
  setInterval(evaluateOnce, freqMs).unref?.();
  evaluateOnce();
}
start();
module.exports = { evaluateOnce, start, baselines };