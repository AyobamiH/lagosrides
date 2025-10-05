// Central in-memory metrics counters (simple prototype)
const metrics = {
  assign_attempts: 0,
  assign_success: 0,
  assign_none: 0,
  notifications_sent: 0,
  offers_sent: 0,
  offers_accepted: 0,
  offers_declined: 0,
  offers_expired: 0,
  rides_completed: 0,
  rides_cancelled: 0,
  rides_assigned: 0, // new counter for successful initial assignments
  time_to_first_offer_ms: [],
  offers_per_assignment: [],
  rematch_count: 0,
  recovery_scanned_total: 0,
  recovery_resumed_total: 0,
  recovery_errors_total: 0,
  recovery_expired_now_total: 0,
  recovery_lock_skipped_total: 0,
  offer_accept_latency_ms: [], // raw samples (bounded)
  buckets_offer_accept: { lt2s: 0, lt5s: 0, lt10s: 0, gte10s: 0 },
  // Match latency buckets (time from ride creation to first offer) in ms thresholds
  buckets_match_latency: { lt1s: 0, lt2s: 0, lt4s: 0, lt8s: 0, gte8s: 0 }
  , offers_per_assignment_buckets: { le1: 0, le2: 0, le3: 0, le5: 0, le8: 0, gt8: 0 }
  , archive_integrity_verified: 0, archive_integrity_mismatch: 0
  // Payment & delivery restore integrity counters
  , payment_archive_integrity_verified: 0, payment_archive_integrity_mismatch: 0
  , delivery_archive_integrity_verified: 0, delivery_archive_integrity_mismatch: 0
  // Multi-entity archive audit counters (sample-based auditor)
  , payment_archive_audit_verified: 0, payment_archive_audit_mismatch: 0, payment_archive_audit_missing: 0
  , delivery_archive_audit_verified: 0, delivery_archive_audit_mismatch: 0, delivery_archive_audit_missing: 0
  , event_bus_dlq_persist_write_errors_total: 0, event_bus_dlq_persist_archived_total: 0, event_bus_dlq_persist_purged_total: 0
  , driver_cache_warm_size: 0, driver_cache_warm_capacity: 0
  , driver_cache_evictions_total: 0, driver_cache_warm_inserts_total: 0, driver_cache_ondemand_inserts_total: 0
  // Pricing quote metrics
  , quotes_issued_total: 0, quotes_applied_total: 0, quotes_expired_total: 0, quotes_mismatch_total: 0, quotes_active: 0
  , quote_age_applied_sum_ms: 0, quote_age_applied_count: 0
  , buckets_quote_age: { lt5s:0, lt15s:0, lt30s:0, lt60s:0, gte60s:0 }
  // Quote nonce age metrics (time from nonce issuance to application)
  , quote_nonce_age_sum_ms: 0, quote_nonce_age_count: 0
  , buckets_quote_nonce_age: { lt5s:0, lt15s:0, lt30s:0, lt60s:0, gte60s:0 }
  // Adjustments
  , adjustments_added_total: 0, adjustments_amount_sum: 0
  // Driver onboarding metrics
  , driver_onboard_started_total: 0
  , driver_onboard_approved_total: 0
  // Manual assignment metrics
  , ride_manual_assign_total: 0
  // Payments
  , payment_initiated_total: 0, payment_authorized_total: 0, payment_capture_partial_total: 0, payment_refund_partial_total: 0
    , payment_captured_total: 0, payment_refunded_total: 0
    , payment_idempotency_evictions_total: 0
  // Pricing migrations
  , pricing_migrations_applied_total: 0, pricing_migrations_failed_total: 0
  // Deliveries
  , deliveries_created_total: 0, deliveries_cancelled_total: 0
  , deliveries_archived_total: 0, deliveries_archive_failed_total: 0
  , payments_archived_total: 0, payments_archive_failed_total: 0
  // Surge
  , surge_version_applied_total: 0, surge_migration_runs_total: 0, surge_versions_installed_total: 0
  , surge_cell_cache_hits_total: 0, surge_cell_cache_misses_total: 0
  // Payment latency samples (init->capture, capture->refund) in ms
  , payment_latency_init_to_capture_ms: []
  , payment_latency_capture_to_refund_ms: []
  , buckets_payment_init_to_capture: { lt1s:0, lt5s:0, lt30s:0, lt120s:0, gte120s:0 }
  , buckets_payment_capture_to_refund: { lt1s:0, lt5s:0, lt30s:0, lt120s:0, gte120s:0 }
  // Payment reconciliation
  , payment_reconciliation_runs_total: 0, payment_reconciliation_errors_total: 0, payment_reconciliation_anomalies_total: 0
  // Event bus publish latency (sendEnvelope attempt timing)
  , event_bus_publish_latency_ms: []
  , buckets_event_bus_publish_latency: { lt10ms:0, lt50ms:0, lt200ms:0, lt1000ms:0, gte1000ms:0 }
  // Rate limiting
  , rate_limit_allow_total: 0, rate_limit_block_total: 0
  // HTTP SLO base metrics
  , http_requests_total: 0, http_requests_errors_total: 0
  // Phase 3 HTTP latency SLO derived metrics
  , http_request_p95_ms: 0
  , http_slo_violations_total: 0
  // Performance baseline & cost optimization
  , performance_baseline_violations_total: 0
  , performance_baseline_offer_accept_p50_ms: 0, performance_baseline_match_latency_p50_ms: 0
  , performance_baseline_offer_accept_p95_ms: 0, performance_baseline_offer_accept_p99_ms: 0
  , performance_baseline_match_latency_p95_ms: 0, performance_baseline_match_latency_p99_ms: 0
  , performance_baseline_offer_accept_target_ms: 0, performance_baseline_match_latency_target_ms: 0
  , performance_baseline_offer_accept_p95_target_ms: 0, performance_baseline_match_latency_p95_target_ms: 0
  , performance_baseline_last_eval_ts: 0
  , performance_baseline_p95_violations_total: 0
  , cost_cache_savings_ms_sum: 0, cost_cache_savings_ms_count: 0, cost_cold_start_total: 0
  , cost_expensive_query_total: 0, cost_expensive_query_ms_sum: 0
  , ride_archive_redaction_coverage_ratio: 0
  , admin_token_issued_total: 0, admin_token_rate_limited_total: 0, admin_token_issue_attempt_total: 0
  , ride_requests_total: 0
  , driver_availability_incorrect_total: 0, driver_availability_checks_total: 0
  // Phase 4 dynamic config & feature flag metrics
  , config_reloads_total: 0
  , config_reload_changes_total: 0
  , feature_flag_eval_total: 0
  , feature_flag_enabled_total: 0
  , feature_flag_defs_total: 0
  // Region tagged request counts (map)
  , http_requests_region: {}
  // Build / release metadata gauges
  , build_info: { version: null, configHash: null }
  // Client RUM aggregated samples
  , rum_navigation_total: 0, rum_action_total: 0
  , rum_nav_latency_sum_ms: 0, rum_nav_latency_count: 0
  , rum_action_latency_sum_ms: 0, rum_action_latency_count: 0
};

const MAX_LAT_SAMPLES = parseInt(process.env.METRICS_LATENCY_SAMPLES_MAX||'500',10);
// Make latency histograms runtime-togglable via a property instead of a closed-over variable
metrics._latencyHistosEnabled = (process.env.METRICS_ENABLE_LATENCY_HISTOS||'true').toLowerCase() !== 'false';
function setLatencyHistosEnabled(v) { metrics._latencyHistosEnabled = !!v; }
function isLatencyHistosEnabled() { return !!metrics._latencyHistosEnabled; }
// Backwards compatibility for any earlier experimental exports
module.exports._setLatencyHistosEnabled = setLatencyHistosEnabled;
module.exports.setLatencyHistosEnabled = setLatencyHistosEnabled;
module.exports.isLatencyHistosEnabled = isLatencyHistosEnabled;
// Test helper to fully clear latency samples/buckets deterministically
module.exports._resetLatencyHistoData = () => {
  metrics.offer_accept_latency_ms.length = 0;
  metrics.time_to_first_offer_ms.length = 0;
  metrics.payment_latency_init_to_capture_ms.length = 0;
  metrics.payment_latency_capture_to_refund_ms.length = 0;
  metrics.event_bus_publish_latency_ms.length = 0;
  ['buckets_offer_accept','buckets_match_latency','buckets_payment_init_to_capture','buckets_payment_capture_to_refund','buckets_event_bus_publish_latency'].forEach(key => {
    if (metrics[key]) Object.keys(metrics[key]).forEach(k => { metrics[key][k] = 0; });
  });
};
function boundedPush(arr, value, cap) { arr.push(value); if (arr.length > cap) arr.splice(0, arr.length - cap); }

function recordOfferAcceptLatency(ms) {
  if (!metrics._latencyHistosEnabled) return;
  boundedPush(metrics.offer_accept_latency_ms, ms, MAX_LAT_SAMPLES);
  if (ms < 2000) metrics.buckets_offer_accept.lt2s++; else if (ms < 5000) metrics.buckets_offer_accept.lt5s++; else if (ms < 10000) metrics.buckets_offer_accept.lt10s++; else metrics.buckets_offer_accept.gte10s++;
}

module.exports = metrics;
module.exports.recordOfferAcceptLatency = function(ms){ try { require('./metricsRegistry.js').bridgeOfferAcceptLatency(ms); } catch(_){} recordOfferAcceptLatency(ms); };

function recordMatchLatency(ms) {
  if (!metrics._latencyHistosEnabled) return;
  boundedPush(metrics.time_to_first_offer_ms, ms, MAX_LAT_SAMPLES);
  if (ms < 1000) metrics.buckets_match_latency.lt1s++; else if (ms < 2000) metrics.buckets_match_latency.lt2s++; else if (ms < 4000) metrics.buckets_match_latency.lt4s++; else if (ms < 8000) metrics.buckets_match_latency.lt8s++; else metrics.buckets_match_latency.gte8s++;
}
module.exports.recordMatchLatency = function(ms){ try { require('./metricsRegistry.js').bridgeMatchLatency(ms); } catch(_){} recordMatchLatency(ms); };

function recordQuoteAge(ms) {
  metrics.quote_age_applied_sum_ms += ms;
  metrics.quote_age_applied_count += 1;
  if (ms < 5000) metrics.buckets_quote_age.lt5s++; else if (ms < 15000) metrics.buckets_quote_age.lt15s++; else if (ms < 30000) metrics.buckets_quote_age.lt30s++; else if (ms < 60000) metrics.buckets_quote_age.lt60s++; else metrics.buckets_quote_age.gte60s++;
}
module.exports.recordQuoteAge = recordQuoteAge;

function recordQuoteNonceAge(ms) {
  metrics.quote_nonce_age_sum_ms += ms;
  metrics.quote_nonce_age_count += 1;
  if (ms < 5000) metrics.buckets_quote_nonce_age.lt5s++; else if (ms < 15000) metrics.buckets_quote_nonce_age.lt15s++; else if (ms < 30000) metrics.buckets_quote_nonce_age.lt30s++; else if (ms < 60000) metrics.buckets_quote_nonce_age.lt60s++; else metrics.buckets_quote_nonce_age.gte60s++;
}
module.exports.recordQuoteNonceAge = recordQuoteNonceAge;

function recordOffersPerAssignment(n) {
  // bucket updates
  if (n <= 1) metrics.offers_per_assignment_buckets.le1++;
  if (n <= 2) metrics.offers_per_assignment_buckets.le2++;
  if (n <= 3) metrics.offers_per_assignment_buckets.le3++;
  if (n <= 5) metrics.offers_per_assignment_buckets.le5++;
  if (n <= 8) metrics.offers_per_assignment_buckets.le8++;
  if (n > 8) metrics.offers_per_assignment_buckets.gt8++;
}
module.exports.recordOffersPerAssignment = recordOffersPerAssignment;

function exportLatency(arr, bucketsObj, name, help, divisors, lines) {
  if (!arr.length) return;
  const sumL = arr.reduce((a,b)=>a+b,0);
  const countL = arr.length;
  const ordered = divisors;
  lines.push(`# TYPE ${name} histogram`);
  let cumL=0; for (const o of ordered) { cumL += bucketsObj[o.key]; lines.push(`${name}_bucket{le="${o.label}"} ${cumL}`); }
  lines.push(`${name}_sum ${sumL/1000}`);
  lines.push(`${name}_count ${countL}`);
}

function asPrometheus() {
  const lines = [];
  // Build info gauge (labels simulated via separate metrics due to simple exporter)
  try {
    if (process.env.APP_VERSION) {
      metrics.build_info.version = process.env.APP_VERSION;
    }
  } catch(_) {}
  if (metrics.build_info.version) {
    lines.push('# HELP app_build_info Application build/version info (dummy gauge with value 1)');
    lines.push('# TYPE app_build_info gauge');
    const ver = metrics.build_info.version || 'unknown';
    const cfg = metrics.build_info.configHash || 'na';
    lines.push(`app_build_info{version="${ver}",config_hash="${cfg}"} 1`);
  }
  // Client RUM simple counters / averages
  c('rum_navigation_total', metrics.rum_navigation_total||0, 'RUM navigation events total');
  c('rum_action_total', metrics.rum_action_total||0, 'RUM action events total');
  if ((metrics.rum_nav_latency_count||0) > 0) {
    lines.push('# HELP rum_navigation_latency_avg_ms Average navigation latency (domContentLoaded approximation)');
    lines.push('# TYPE rum_navigation_latency_avg_ms gauge');
    lines.push(`rum_navigation_latency_avg_ms ${metrics.rum_nav_latency_sum_ms / metrics.rum_nav_latency_count}`);
  }
  if ((metrics.rum_action_latency_count||0) > 0) {
    lines.push('# HELP rum_action_latency_avg_ms Average action latency');
    lines.push('# TYPE rum_action_latency_avg_ms gauge');
    lines.push(`rum_action_latency_avg_ms ${metrics.rum_action_latency_sum_ms / metrics.rum_action_latency_count}`);
  }
  // Redis status gauge
  try {
    const redis = require('./redisClient');
    const st = redis.status();
    lines.push('# HELP redis_up Redis availability (1=connected or optional disabled gracefully)');
    lines.push('# TYPE redis_up gauge');
    const up = (st.enabled && st.ready) ? 1 : (st.enabled && st.optional && st.permanentlyFailed ? 0 : (st.enabled ? 0 : 1));
    lines.push(`redis_up ${up}`);
    lines.push('# HELP redis_connection_attempts_total Attempts to connect to Redis');
    lines.push('# TYPE redis_connection_attempts_total counter');
    lines.push(`redis_connection_attempts_total ${st.attempts}`);
  } catch (_) { /* ignore */ }
  function c(name, val, help) { lines.push(`# HELP ${name} ${help || name}`); lines.push(`# TYPE ${name} counter`); lines.push(`${name} ${val}`); }
  c('ride_offers_sent_total', metrics.offers_sent);
  c('ride_offers_accepted_total', metrics.offers_accepted);
  c('ride_offers_declined_total', metrics.offers_declined);
  c('ride_offers_expired_total', metrics.offers_expired);
  c('ride_completed_total', metrics.rides_completed);
  c('ride_cancelled_total', metrics.rides_cancelled);
  // Driver onboarding
  if (typeof metrics.driver_onboard_started_total === 'number') c('driver_onboard_started_total', metrics.driver_onboard_started_total, 'Driver onboarding started');
  if (typeof metrics.driver_onboard_approved_total === 'number') c('driver_onboard_approved_total', metrics.driver_onboard_approved_total, 'Driver onboarding approved');
  // Manual assign
  if (typeof metrics.ride_manual_assign_total === 'number') c('ride_manual_assign_total', metrics.ride_manual_assign_total, 'Rides manually assigned');
  // Payments
  if (typeof metrics.payment_initiated_total === 'number') c('payment_initiated_total', metrics.payment_initiated_total, 'Payments initiated');
  if (typeof metrics.payment_authorized_total === 'number') c('payment_authorized_total', metrics.payment_authorized_total, 'Payments authorized');
  if (typeof metrics.payment_capture_partial_total === 'number') c('payment_capture_partial_total', metrics.payment_capture_partial_total, 'Partial payment captures');
  if (typeof metrics.payment_refund_partial_total === 'number') c('payment_refund_partial_total', metrics.payment_refund_partial_total, 'Partial payment refunds');
  if (typeof metrics.payment_captured_total === 'number') c('payment_captured_total', metrics.payment_captured_total, 'Payments fully captured');
  if (typeof metrics.payment_refunded_total === 'number') c('payment_refunded_total', metrics.payment_refunded_total, 'Payments fully refunded');
  if (typeof metrics.payment_idempotency_evictions_total === 'number') c('payment_idempotency_evictions_total', metrics.payment_idempotency_evictions_total, 'Expired payment idempotency entries evicted');
  if (typeof metrics.payment_reconciliation_runs_total === 'number') c('payment_reconciliation_runs_total', metrics.payment_reconciliation_runs_total, 'Payment reconciliation runs executed');
  if (typeof metrics.payment_reconciliation_errors_total === 'number') c('payment_reconciliation_errors_total', metrics.payment_reconciliation_errors_total, 'Payment reconciliation run errors');
  if (typeof metrics.payment_reconciliation_anomalies_total === 'number') c('payment_reconciliation_anomalies_total', metrics.payment_reconciliation_anomalies_total, 'Payment reconciliation anomalies detected');
  if (typeof metrics.pricing_migrations_applied_total === 'number') c('pricing_migrations_applied_total', metrics.pricing_migrations_applied_total, 'Pricing migrations applied in-flight');
  if (typeof metrics.pricing_migrations_failed_total === 'number') c('pricing_migrations_failed_total', metrics.pricing_migrations_failed_total, 'Pricing migration failures');
  // Deliveries
  if (typeof metrics.deliveries_created_total === 'number') c('deliveries_created_total', metrics.deliveries_created_total, 'Deliveries created');
  if (typeof metrics.deliveries_cancelled_total === 'number') c('deliveries_cancelled_total', metrics.deliveries_cancelled_total, 'Deliveries cancelled');
  if (typeof metrics.deliveries_archived_total === 'number') c('deliveries_archived_total', metrics.deliveries_archived_total, 'Deliveries archived');
  if (typeof metrics.deliveries_archive_failed_total === 'number') c('deliveries_archive_failed_total', metrics.deliveries_archive_failed_total, 'Delivery archive batches failed');
  if (typeof metrics.payments_archived_total === 'number') c('payments_archived_total', metrics.payments_archived_total, 'Payments archived');
  if (typeof metrics.payments_archive_failed_total === 'number') c('payments_archive_failed_total', metrics.payments_archive_failed_total, 'Payment archive batches failed');
  if (typeof metrics.surge_version_applied_total === 'number') c('surge_version_applied_total', metrics.surge_version_applied_total, 'Surge version lookups applied');
  if (typeof metrics.surge_migration_runs_total === 'number') c('surge_migration_runs_total', metrics.surge_migration_runs_total, 'Background surge migration runs');
  if (typeof metrics.surge_versions_installed_total === 'number') c('surge_versions_installed_total', metrics.surge_versions_installed_total, 'Surge versions installed');
  if (typeof metrics.surge_version_latest_total === 'number') c('surge_version_latest_total', metrics.surge_version_latest_total, 'Requests using currently active surge version');
  if (typeof metrics.surge_cell_cache_hits_total === 'number') c('surge_cell_cache_hits_total', metrics.surge_cell_cache_hits_total, 'Surge cell multiplier cache hits');
  if (typeof metrics.surge_cell_cache_misses_total === 'number') c('surge_cell_cache_misses_total', metrics.surge_cell_cache_misses_total, 'Surge cell multiplier cache misses');
  if (typeof metrics.ride_updates_total === 'number') c('ride_updates_total', metrics.ride_updates_total, 'Ride update (patch) operations');
  // Pricing quote counters
  c('pricing_quotes_issued_total', metrics.quotes_issued_total||0, 'Pricing quotes issued');
  c('pricing_quotes_applied_total', metrics.quotes_applied_total||0, 'Pricing quotes successfully applied to ride creation');
  c('pricing_quotes_expired_total', metrics.quotes_expired_total||0, 'Pricing quotes expired before use');
  c('pricing_quotes_mismatch_total', metrics.quotes_mismatch_total||0, 'Pricing quotes presented that failed geometry/product validation');
  if (typeof metrics.quotes_nonce_replay_total === 'number') {
    c('pricing_quotes_nonce_replay_total', metrics.quotes_nonce_replay_total, 'Pricing quotes rejected due to nonce replay (distributed)');
  }
  // Adjustments counters
  c('ride_adjustments_added_total', metrics.adjustments_added_total||0, 'Ride fare adjustments added');
    if (typeof metrics.rides_final_fare_set === 'number') {
      c('ride_final_fare_set_total', metrics.rides_final_fare_set, 'Rides where final fare was computed/set');
    }
  lines.push('# HELP ride_adjustments_amount_sum Total sum of adjustment amounts (currency units)');
  lines.push('# TYPE ride_adjustments_amount_sum counter');
  lines.push(`ride_adjustments_amount_sum ${metrics.adjustments_amount_sum||0}`);
  // Dynamic per-type counters (keys starting with adjustments_type_total_)
  Object.keys(metrics).filter(k => k.startsWith('adjustments_type_total_')).forEach(k => {
    const promName = k.replace('adjustments_','ride_');
    c(promName, metrics[k], `Ride adjustments of type ${k.substring('adjustments_type_total_'.length)}`);
  });
  // Active quote gauge
  lines.push('# HELP pricing_quotes_active Current number of active (unexpired) pricing quotes known locally');
  lines.push('# TYPE pricing_quotes_active gauge');
  lines.push(`pricing_quotes_active ${metrics.quotes_active||0}`);
  // Quote age histogram-like
  if (metrics.quote_age_applied_count) {
    const sum = metrics.quote_age_applied_sum_ms;
    const count = metrics.quote_age_applied_count;
    const b = metrics.buckets_quote_age;
    const ordered = [ { le:5000, v:b.lt5s }, { le:15000, v:b.lt15s }, { le:30000, v:b.lt30s }, { le:60000, v:b.lt60s }, { le:'+Inf', v:b.gte60s } ];
    lines.push('# TYPE pricing_quote_age_applied_ms histogram');
    let cum=0; for (const entry of ordered) { cum += entry.v; lines.push(`pricing_quote_age_applied_ms_bucket{le="${entry.le}"} ${cum}`); }
    lines.push(`pricing_quote_age_applied_ms_sum ${sum}`);
    lines.push(`pricing_quote_age_applied_ms_count ${count}`);
  }
  // Quote nonce age histogram-like (age of nonce at application time)
  if (metrics.quote_nonce_age_count) {
    const sumN = metrics.quote_nonce_age_sum_ms;
    const countN = metrics.quote_nonce_age_count;
    const bN = metrics.buckets_quote_nonce_age;
    const orderedN = [ { le:5000, v:bN.lt5s }, { le:15000, v:bN.lt15s }, { le:30000, v:bN.lt30s }, { le:60000, v:bN.lt60s }, { le:'+Inf', v:bN.gte60s } ];
    lines.push('# TYPE pricing_quote_nonce_age_ms histogram');
    let cumN=0; for (const entry of orderedN) { cumN += entry.v; lines.push(`pricing_quote_nonce_age_ms_bucket{le="${entry.le}"} ${cumN}`); }
    lines.push(`pricing_quote_nonce_age_ms_sum ${sumN}`);
    lines.push(`pricing_quote_nonce_age_ms_count ${countN}`);
  }
  if (typeof metrics.recovery_expired_now_total === 'number') c('ride_recovery_offers_force_expired_total', metrics.recovery_expired_now_total, 'Offers force-expired during recovery due to past expiry time');
  if (typeof metrics.recovery_lock_skipped_total === 'number') c('ride_recovery_lock_skipped_total', metrics.recovery_lock_skipped_total, 'Recovery attempts skipped due to existing lease');
  if (typeof metrics.rides_assigned === 'number') c('ride_assignment_success_total', metrics.rides_assigned);
  // socket metrics (conditionally present)
  function optionalCounter(name, val, help) { if (typeof val === 'number') { c(name, val, help); } }
  optionalCounter('socket_connections_total', metrics.socket_connections_total, 'Total socket connections accepted');
  optionalCounter('socket_disconnects_total', metrics.socket_disconnects_total, 'Total socket disconnects');
  optionalCounter('socket_idle_disconnects_total', metrics.socket_idle_disconnects, 'Sockets disconnected due to idle timeout');
  optionalCounter('socket_events_inbound_total', metrics.socket_events_inbound, 'Inbound socket events observed');
  optionalCounter('socket_events_outbound_total', metrics.socket_events_outbound, 'Outbound socket events emitted');
  optionalCounter('socket_rate_limited_total', metrics.socket_rate_limited, 'Inbound events dropped due to rate limit');
  optionalCounter('socket_dropped_events_total', metrics.socket_dropped_events, 'Outbound events dropped due to backpressure');
  if (typeof metrics.offer_expiry_queue_size === 'number') {
    lines.push('# HELP offer_expiry_queue_size Pending offer expiry queue length');
    lines.push('# TYPE offer_expiry_queue_size gauge');
    lines.push(`offer_expiry_queue_size ${metrics.offer_expiry_queue_size}`);
  }
  // driver cache metrics
  optionalCounter('driver_cache_hits_total', metrics.driver_cache_hits_total, 'Driver warm cache hits');
  optionalCounter('driver_cache_misses_total', metrics.driver_cache_misses_total, 'Driver warm cache misses');
  // Hit ratio gauge (simple instantaneous calculation)
  if (typeof metrics.driver_cache_hits_total === 'number' || typeof metrics.driver_cache_misses_total === 'number') {
    const h = metrics.driver_cache_hits_total || 0;
    const m = metrics.driver_cache_misses_total || 0;
    const ratio = (h + m) ? h / (h + m) : 0;
    lines.push('# HELP driver_cache_hit_ratio Driver cache hit ratio (0-1)');
    lines.push('# TYPE driver_cache_hit_ratio gauge');
    lines.push(`driver_cache_hit_ratio ${ratio.toFixed(4)}`);
  }
  if (typeof metrics.driver_cache_warm_size === 'number') {
    const cap = metrics.driver_cache_warm_capacity || 0;
    const coverage = cap ? metrics.driver_cache_warm_size / cap : 0;
    lines.push('# HELP driver_cache_warm_coverage_ratio Warm cache coverage ratio (0-1 of configured capacity)');
    lines.push('# TYPE driver_cache_warm_coverage_ratio gauge');
    lines.push(`driver_cache_warm_coverage_ratio ${coverage.toFixed(4)}`);
    lines.push('# HELP driver_cache_warm_size Warm cache current size');
    lines.push('# TYPE driver_cache_warm_size gauge');
    lines.push(`driver_cache_warm_size ${metrics.driver_cache_warm_size}`);
  }
  if (typeof metrics.driver_cache_evictions_total === 'number') {
    c('driver_cache_evictions_total', metrics.driver_cache_evictions_total, 'Warm driver cache evictions (LRU removals)');
    c('driver_cache_warm_inserts_total', metrics.driver_cache_warm_inserts_total||0, 'Warm driver cache inserts from startup warmup');
    c('driver_cache_ondemand_inserts_total', metrics.driver_cache_ondemand_inserts_total||0, 'Warm driver cache inserts from on-demand discovery');
  }
  optionalCounter('jwt_verify_fallback_total', metrics.jwt_verify_fallback_total, 'JWT verifications satisfied by previous secret');
  // histogram-esque export for offer accept latency
  const sum = metrics.offer_accept_latency_ms.reduce((a,b)=>a+b,0);
  const count = metrics.offer_accept_latency_ms.length;
  const buckets = [
    { le: 2, v: metrics.buckets_offer_accept.lt2s },
    { le: 5, v: metrics.buckets_offer_accept.lt5s },
    { le: 10, v: metrics.buckets_offer_accept.lt10s },
    { le: '+Inf', v: metrics.buckets_offer_accept.gte10s }
  ];
  lines.push('# TYPE ride_offer_accept_latency_seconds histogram');
  let cumulative = 0;
  for (const b of buckets) { cumulative += b.v; lines.push(`ride_offer_accept_latency_seconds_bucket{le="${b.le}"} ${cumulative}`); }
  lines.push(`ride_offer_accept_latency_seconds_sum ${sum/1000}`);
  lines.push(`ride_offer_accept_latency_seconds_count ${count}`);

  // Match latency histogram
  const matchSum = metrics.time_to_first_offer_ms.reduce((a,b)=>a+b,0);
  const matchCount = metrics.time_to_first_offer_ms.length;
  const matchBuckets = [
    { le: 1, v: metrics.buckets_match_latency.lt1s },
    { le: 2, v: metrics.buckets_match_latency.lt2s },
    { le: 4, v: metrics.buckets_match_latency.lt4s },
    { le: 8, v: metrics.buckets_match_latency.lt8s },
    { le: '+Inf', v: metrics.buckets_match_latency.gte8s }
  ];
  lines.push('# TYPE ride_match_latency_seconds histogram');
  let matchCumulative = 0;
  for (const b of matchBuckets) { matchCumulative += b.v; lines.push(`ride_match_latency_seconds_bucket{le="${b.le}"} ${matchCumulative}`); }
  lines.push(`ride_match_latency_seconds_sum ${matchSum/1000}`);
  lines.push(`ride_match_latency_seconds_count ${matchCount}`);

  // Payment latency histograms
  exportLatency(metrics.payment_latency_init_to_capture_ms, metrics.buckets_payment_init_to_capture, 'payment_init_to_capture_seconds', 'Payment latency from initiation to full capture', [
    { key:'lt1s', label:'1' }, { key:'lt5s', label:'5' }, { key:'lt30s', label:'30' }, { key:'lt120s', label:'120' }, { key:'gte120s', label:'+Inf' }
  ], lines);
  exportLatency(metrics.payment_latency_capture_to_refund_ms, metrics.buckets_payment_capture_to_refund, 'payment_capture_to_refund_seconds', 'Payment latency from capture to full refund', [
    { key:'lt1s', label:'1' }, { key:'lt5s', label:'5' }, { key:'lt30s', label:'30' }, { key:'lt120s', label:'120' }, { key:'gte120s', label:'+Inf' }
  ], lines);
  exportLatency(metrics.event_bus_publish_latency_ms, metrics.buckets_event_bus_publish_latency, 'event_bus_publish_latency_seconds', 'Latency of event bus publish attempts', [
    { key:'lt10ms', label:'0.01' }, { key:'lt50ms', label:'0.05' }, { key:'lt200ms', label:'0.2' }, { key:'lt1000ms', label:'1' }, { key:'gte1000ms', label:'+Inf' }
  ], lines);

  // Housekeeping counters (if initialized)
  if (metrics.housekeeping) {
    const hk = metrics.housekeeping;
    const hkCounter = (name, val, help) => { lines.push(`# HELP ${name} ${help||name}`); lines.push(`# TYPE ${name} counter`); lines.push(`${name} ${val}`); };
    hkCounter('ride_housekeeping_expired_total', hk.expired||0, 'Rides expired by housekeeping');
    hkCounter('ride_housekeeping_offers_pruned_total', hk.offers_pruned||0, 'Offers removed by pruning');
    hkCounter('ride_housekeeping_archived_total', hk.archived||0, 'Rides archived (placeholder)');
    if (typeof hk.purged === 'number') hkCounter('ride_housekeeping_archives_purged_total', hk.purged||0, 'Archived rides purged past long-term retention');
  }

  // Archive integrity counters
  if (typeof metrics.archive_integrity_verified === 'number') {
    c('ride_archive_integrity_verified_total', metrics.archive_integrity_verified, 'Archived rides restored with valid integrity hash');
    c('ride_archive_integrity_mismatch_total', metrics.archive_integrity_mismatch, 'Archived rides restored with integrity hash mismatch');
    // Drift ratio (mismatches / (verified + mismatches))
    const verified = metrics.archive_integrity_verified||0;
    const mismatched = metrics.archive_integrity_mismatch||0;
    const denom = verified + mismatched;
    const ratio = denom ? (mismatched / denom) : 0;
    lines.push('# HELP ride_archive_integrity_mismatch_ratio Proportion of archive integrity checks that failed');
    lines.push('# TYPE ride_archive_integrity_mismatch_ratio gauge');
    lines.push(`ride_archive_integrity_mismatch_ratio ${ratio.toFixed(6)}`);
  }
  // Ride archive redaction coverage gauge
  if (typeof metrics.ride_archive_redaction_coverage_ratio === 'number') {
    lines.push('# HELP ride_archive_redaction_coverage_ratio Proportion of archived rides with redaction applied');
    lines.push('# TYPE ride_archive_redaction_coverage_ratio gauge');
    lines.push(`ride_archive_redaction_coverage_ratio ${metrics.ride_archive_redaction_coverage_ratio.toFixed(6)}`);
  }
  // Payment integrity counters
  if (typeof metrics.payment_archive_integrity_verified === 'number') {
    c('payment_archive_integrity_verified_total', metrics.payment_archive_integrity_verified, 'Archived payments restored with valid integrity hash');
    c('payment_archive_integrity_mismatch_total', metrics.payment_archive_integrity_mismatch||0, 'Archived payments restored with integrity hash mismatch');
    const pv = metrics.payment_archive_integrity_verified||0;
    const pm = metrics.payment_archive_integrity_mismatch||0;
    const pden = pv + pm; const pratio = pden ? (pm / pden) : 0;
    lines.push('# HELP payment_archive_integrity_mismatch_ratio Proportion of payment archive integrity checks that failed');
    lines.push('# TYPE payment_archive_integrity_mismatch_ratio gauge');
    lines.push(`payment_archive_integrity_mismatch_ratio ${pratio.toFixed(6)}`);
  }
  // Delivery integrity counters
  if (typeof metrics.delivery_archive_integrity_verified === 'number') {
    c('delivery_archive_integrity_verified_total', metrics.delivery_archive_integrity_verified, 'Archived deliveries restored with valid integrity hash');
    c('delivery_archive_integrity_mismatch_total', metrics.delivery_archive_integrity_mismatch||0, 'Archived deliveries restored with integrity hash mismatch');
    const dv = metrics.delivery_archive_integrity_verified||0;
    const dm = metrics.delivery_archive_integrity_mismatch||0;
    const dden = dv + dm; const dratio = dden ? (dm / dden) : 0;
    lines.push('# HELP delivery_archive_integrity_mismatch_ratio Proportion of delivery archive integrity checks that failed');
    lines.push('# TYPE delivery_archive_integrity_mismatch_ratio gauge');
    lines.push(`delivery_archive_integrity_mismatch_ratio ${dratio.toFixed(6)}`);
  }
  if (typeof metrics.archive_audit_verified === 'number') {
    c('ride_archive_audit_verified_total', metrics.archive_audit_verified, 'Archived rides verified by audit process');
    c('ride_archive_audit_mismatch_total', metrics.archive_audit_mismatch||0, 'Archived rides found with mismatched hashes during audit');
    c('ride_archive_audit_missing_total', metrics.archive_audit_missing||0, 'Archived rides missing integrity hash during audit');
    if (typeof metrics.payment_archive_audit_verified === 'number') {
      c('payment_archive_audit_verified_total', metrics.payment_archive_audit_verified, 'Archived payments verified by audit process');
      c('payment_archive_audit_mismatch_total', metrics.payment_archive_audit_mismatch||0, 'Archived payments found mismatched during audit');
      c('payment_archive_audit_missing_total', metrics.payment_archive_audit_missing||0, 'Archived payments missing integrity hash during audit');
    }
    if (typeof metrics.delivery_archive_audit_verified === 'number') {
      c('delivery_archive_audit_verified_total', metrics.delivery_archive_audit_verified, 'Archived deliveries verified by audit process');
      c('delivery_archive_audit_mismatch_total', metrics.delivery_archive_audit_mismatch||0, 'Archived deliveries found mismatched during audit');
      c('delivery_archive_audit_missing_total', metrics.delivery_archive_audit_missing||0, 'Archived deliveries missing integrity hash during audit');
    }
  }
  if (typeof metrics.archive_audit_runs_total === 'number') {
    c('ride_archive_audit_runs_total', metrics.archive_audit_runs_total, 'Archive audit runs executed');
    c('ride_archive_audit_errors_total', metrics.archive_audit_errors_total||0, 'Archive audit run errors');
    // Gauges
    lines.push('# HELP ride_archive_audit_last_run_timestamp_ms Last archive audit run timestamp (ms since epoch)');
    lines.push('# TYPE ride_archive_audit_last_run_timestamp_ms gauge');
    lines.push(`ride_archive_audit_last_run_timestamp_ms ${metrics.archive_audit_last_run_ts||0}`);
    lines.push('# HELP ride_archive_audit_last_mismatches Last archive audit run mismatched count');
    lines.push('# TYPE ride_archive_audit_last_mismatches gauge');
    lines.push(`ride_archive_audit_last_mismatches ${metrics.archive_audit_last_mismatches||0}`);
  }
  if (typeof metrics.archive_quarantined_total === 'number') {
    c('ride_archive_quarantined_total', metrics.archive_quarantined_total, 'Archived rides moved to quarantine state');
  }

  // Circuit breaker metrics (dynamic)
  try {
    const { listBreakers } = require('./circuitBreaker');
    const brs = listBreakers();
    if (brs.length) {
      lines.push('# HELP circuit_breaker_state State of circuit breakers (0=closed,1=half_open,2=open)');
      lines.push('# TYPE circuit_breaker_state gauge');
      for (const b of brs) {
        const stateVal = b.state === 'closed' ? 0 : (b.state === 'half_open' ? 1 : 2);
        lines.push(`circuit_breaker_state{name="${b.name}"} ${stateVal}`);
      }
      lines.push('# HELP circuit_breaker_opens_total Total times circuit breakers opened');
      lines.push('# TYPE circuit_breaker_opens_total counter');
      for (const b of brs) lines.push(`circuit_breaker_opens_total{name="${b.name}"} ${b.opens}`);
      lines.push('# HELP circuit_breaker_failures_total Total operation failures recorded by breaker');
      lines.push('# TYPE circuit_breaker_failures_total counter');
      for (const b of brs) lines.push(`circuit_breaker_failures_total{name="${b.name}"} ${b.totalFailures}`);
      lines.push('# HELP circuit_breaker_successes_total Total operation successes recorded by breaker');
      lines.push('# TYPE circuit_breaker_successes_total counter');
      for (const b of brs) lines.push(`circuit_breaker_successes_total{name="${b.name}"} ${b.totalSuccesses}`);
      lines.push('# HELP circuit_breaker_open_duration_seconds Seconds current breakers have been open (0 if closed)');
      lines.push('# TYPE circuit_breaker_open_duration_seconds gauge');
      const now = Date.now();
      for (const b of brs) {
        const dur = (b.state === 'open' && b.openedAt) ? ((now - b.openedAt)/1000).toFixed(3) : 0;
        lines.push(`circuit_breaker_open_duration_seconds{name="${b.name}"} ${dur}`);
      }
    }
  } catch (_) { /* ignore breaker metrics errors */ }

  // Event bus metrics
  try {
    const eb = require('./eventBus');
    const st = eb.status();
    lines.push('# HELP event_bus_connected Event bus connection status (1=connected,0=not)');
    lines.push('# TYPE event_bus_connected gauge');
    lines.push(`event_bus_connected ${metrics.event_bus_connected||0}`);
    lines.push('# HELP event_bus_buffer_size Current event bus buffer size');
    lines.push('# TYPE event_bus_buffer_size gauge');
    lines.push(`event_bus_buffer_size ${metrics.event_bus_buffer_size||0}`);
  lines.push('# HELP event_bus_buffer_max Configured event bus max buffer size');
  lines.push('# TYPE event_bus_buffer_max gauge');
  lines.push(`event_bus_buffer_max ${st.maxBuffer}`);
    lines.push('# HELP event_bus_published_total Total successfully published events');
    lines.push('# TYPE event_bus_published_total counter');
    lines.push(`event_bus_published_total ${metrics.event_bus_published_total||0}`);
    lines.push('# HELP event_bus_failed_total Total failed publish attempts');
    lines.push('# TYPE event_bus_failed_total counter');
    lines.push(`event_bus_failed_total ${metrics.event_bus_failed_total||0}`);
    lines.push('# HELP event_bus_buffer_dropped_total Events dropped due to full buffer');
    lines.push('# TYPE event_bus_buffer_dropped_total counter');
    lines.push(`event_bus_buffer_dropped_total ${metrics.event_bus_buffer_dropped_total||0}`);
    lines.push('# HELP event_bus_connect_attempts_total Event bus connect attempts');
    lines.push('# TYPE event_bus_connect_attempts_total counter');
    lines.push(`event_bus_connect_attempts_total ${metrics.event_bus_connect_attempts_total||0}`);
    // Extended reliability metrics
    lines.push('# HELP event_bus_publish_retries_total Total publish retry attempts');
    lines.push('# TYPE event_bus_publish_retries_total counter');
    lines.push(`event_bus_publish_retries_total ${metrics.event_bus_publish_retries_total||0}`);
    lines.push('# HELP event_bus_dlq_total Total events routed to DLQ after max attempts');
    lines.push('# TYPE event_bus_dlq_total counter');
    lines.push(`event_bus_dlq_total ${metrics.event_bus_dlq_total||0}`);
    lines.push('# HELP event_bus_dlq_size Current DLQ in-memory size');
    lines.push('# TYPE event_bus_dlq_size gauge');
    lines.push(`event_bus_dlq_size ${metrics.event_bus_dlq_size||0}`);
    lines.push('# HELP event_bus_consumer_errors_total Total consumer (inbound) processing errors');
    lines.push('# TYPE event_bus_consumer_errors_total counter');
    lines.push(`event_bus_consumer_errors_total ${metrics.event_bus_consumer_errors_total||0}`);
    lines.push('# HELP event_bus_consumer_processed_total Total inbound events successfully processed');
    lines.push('# TYPE event_bus_consumer_processed_total counter');
    lines.push(`event_bus_consumer_processed_total ${metrics.event_bus_consumer_processed_total||0}`);
  lines.push('# HELP event_bus_dlq_requeued_total Total DLQ envelopes requeued');
  lines.push('# TYPE event_bus_dlq_requeued_total counter');
  lines.push(`event_bus_dlq_requeued_total ${metrics.event_bus_dlq_requeued_total||0}`);
  lines.push('# HELP event_bus_consumer_idempotent_skip_total Total inbound events skipped due to idempotency cache');
  lines.push('# TYPE event_bus_consumer_idempotent_skip_total counter');
  lines.push(`event_bus_consumer_idempotent_skip_total ${metrics.event_bus_consumer_idempotent_skip_total||0}`);
  lines.push('# HELP event_bus_inbound_total Total inbound envelopes observed (before filtering)');
  lines.push('# TYPE event_bus_inbound_total counter');
  lines.push(`event_bus_inbound_total ${metrics.event_bus_inbound_total||0}`);
  if (typeof metrics.event_bus_dlq_persist_write_errors_total === 'number') {
    lines.push('# HELP event_bus_dlq_persist_write_errors_total DLQ persistence write errors');
    lines.push('# TYPE event_bus_dlq_persist_write_errors_total counter');
    lines.push(`event_bus_dlq_persist_write_errors_total ${metrics.event_bus_dlq_persist_write_errors_total||0}`);
    lines.push('# HELP event_bus_dlq_persist_archived_total Persisted DLQ records marked archived');
    lines.push('# TYPE event_bus_dlq_persist_archived_total counter');
    lines.push(`event_bus_dlq_persist_archived_total ${metrics.event_bus_dlq_persist_archived_total||0}`);
    lines.push('# HELP event_bus_dlq_persist_purged_total Persisted DLQ records flagged deleted/purged');
    lines.push('# TYPE event_bus_dlq_persist_purged_total counter');
    lines.push(`event_bus_dlq_persist_purged_total ${metrics.event_bus_dlq_persist_purged_total||0}`);
  }
  } catch (_) { /* ignore event bus metrics errors */ }

  // Rate limiting metrics
  if (typeof metrics.rate_limit_allow_total === 'number') {
    lines.push('# HELP rate_limit_allow_total Total allowed requests after rate limiting');
    lines.push('# TYPE rate_limit_allow_total counter');
    lines.push(`rate_limit_allow_total ${metrics.rate_limit_allow_total||0}`);
    lines.push('# HELP rate_limit_block_total Total blocked requests by rate limiting');
    lines.push('# TYPE rate_limit_block_total counter');
    lines.push(`rate_limit_block_total ${metrics.rate_limit_block_total||0}`);
    if (metrics.rate_limit_allow_segment) {
      lines.push('# HELP rate_limit_allow_segment_total Allowed requests per rate limit segment');
      lines.push('# TYPE rate_limit_allow_segment_total counter');
      for (const [seg,val] of Object.entries(metrics.rate_limit_allow_segment)) lines.push(`rate_limit_allow_segment_total{segment="${seg}"} ${val}`);
    }
    if (metrics.rate_limit_block_segment) {
      lines.push('# HELP rate_limit_block_segment_total Blocked requests per rate limit segment');
      lines.push('# TYPE rate_limit_block_segment_total counter');
      for (const [seg,val] of Object.entries(metrics.rate_limit_block_segment)) lines.push(`rate_limit_block_segment_total{segment="${seg}"} ${val}`);
    }
  }

  // HTTP request SLO metrics
  if (typeof metrics.http_requests_total === 'number') {
    lines.push('# HELP http_requests_total Total HTTP requests received');
    lines.push('# TYPE http_requests_total counter');
    lines.push(`http_requests_total ${metrics.http_requests_total||0}`);
    lines.push('# HELP http_requests_errors_total Total HTTP 5xx errors');
    lines.push('# TYPE http_requests_errors_total counter');
    lines.push(`http_requests_errors_total ${metrics.http_requests_errors_total||0}`);
    if (metrics.http_request_duration_buckets) {
      lines.push('# HELP http_request_duration_ms Request duration histogram (ms)');
      lines.push('# TYPE http_request_duration_ms histogram');
      const b = metrics.http_request_duration_buckets;
      const ordered = [ ['50', b.lt50||0], ['100', b.lt100||0], ['250', b.lt250||0], ['500', b.lt500||0], ['1000', b.lt1000||0], ['+Inf', (b.gte1000||0)] ];
      let cum = 0; for (const [le,v] of ordered) { cum += v; lines.push(`http_request_duration_ms_bucket{le="${le}"} ${cum}`); }
      lines.push(`http_request_duration_ms_sum ${metrics.http_request_duration_sum_ms||0}`);
      lines.push(`http_request_duration_ms_count ${metrics.http_request_duration_count||0}`);
    }
    if (typeof metrics.http_request_p95_ms === 'number') {
      lines.push('# HELP http_request_p95_ms Estimated HTTP request latency P95 (ms)');
      lines.push('# TYPE http_request_p95_ms gauge');
      lines.push(`http_request_p95_ms ${metrics.http_request_p95_ms||0}`);
      lines.push('# HELP http_slo_violations_total HTTP SLO p95 breach events');
      lines.push('# TYPE http_slo_violations_total counter');
      lines.push(`http_slo_violations_total ${metrics.http_slo_violations_total||0}`);
    }
  }
  // Performance baseline gauges
  if (typeof metrics.performance_baseline_offer_accept_p50_ms === 'number') {
    lines.push('# HELP performance_baseline_offer_accept_p50_ms Observed P50 offer accept latency (ms)');
    lines.push('# TYPE performance_baseline_offer_accept_p50_ms gauge');
    lines.push(`performance_baseline_offer_accept_p50_ms ${metrics.performance_baseline_offer_accept_p50_ms||0}`);
    lines.push('# HELP performance_baseline_offer_accept_target_ms Configured baseline target P50 offer accept latency (ms)');
    lines.push('# TYPE performance_baseline_offer_accept_target_ms gauge');
    lines.push(`performance_baseline_offer_accept_target_ms ${metrics.performance_baseline_offer_accept_target_ms||0}`);
  }
  if (typeof metrics.performance_baseline_match_latency_p50_ms === 'number') {
    lines.push('# HELP performance_baseline_match_latency_p50_ms Observed P50 match latency (ms)');
    lines.push('# TYPE performance_baseline_match_latency_p50_ms gauge');
    lines.push(`performance_baseline_match_latency_p50_ms ${metrics.performance_baseline_match_latency_p50_ms||0}`);
    lines.push('# HELP performance_baseline_match_latency_target_ms Configured baseline target P50 match latency (ms)');
    lines.push('# TYPE performance_baseline_match_latency_target_ms gauge');
    lines.push(`performance_baseline_match_latency_target_ms ${metrics.performance_baseline_match_latency_target_ms||0}`);
  // p95/p99 gauges (no targets yet)
  lines.push('# HELP performance_baseline_offer_accept_p95_ms Observed P95 offer accept latency (ms)');
  lines.push('# TYPE performance_baseline_offer_accept_p95_ms gauge');
  lines.push(`performance_baseline_offer_accept_p95_ms ${metrics.performance_baseline_offer_accept_p95_ms||0}`);
  lines.push('# HELP performance_baseline_offer_accept_p99_ms Observed P99 offer accept latency (ms)');
  lines.push('# TYPE performance_baseline_offer_accept_p99_ms gauge');
  lines.push(`performance_baseline_offer_accept_p99_ms ${metrics.performance_baseline_offer_accept_p99_ms||0}`);
  lines.push('# HELP performance_baseline_match_latency_p95_ms Observed P95 match latency (ms)');
  lines.push('# TYPE performance_baseline_match_latency_p95_ms gauge');
  lines.push(`performance_baseline_match_latency_p95_ms ${metrics.performance_baseline_match_latency_p95_ms||0}`);
  lines.push('# HELP performance_baseline_match_latency_p99_ms Observed P99 match latency (ms)');
  lines.push('# TYPE performance_baseline_match_latency_p99_ms gauge');
  lines.push(`performance_baseline_match_latency_p99_ms ${metrics.performance_baseline_match_latency_p99_ms||0}`);
    lines.push('# HELP performance_baseline_violations_total Total baseline p50 threshold breaches');
    lines.push('# TYPE performance_baseline_violations_total counter');
    lines.push(`performance_baseline_violations_total ${metrics.performance_baseline_violations_total||0}`);
  }
  if (typeof metrics.performance_baseline_last_eval_ts === 'number') {
    lines.push('# HELP performance_baseline_last_eval_timestamp_ms Last baseline evaluation timestamp (ms since epoch)');
    lines.push('# TYPE performance_baseline_last_eval_timestamp_ms gauge');
    lines.push(`performance_baseline_last_eval_timestamp_ms ${metrics.performance_baseline_last_eval_ts||0}`);
  }
  if (typeof metrics.performance_baseline_offer_accept_p95_target_ms === 'number' && metrics.performance_baseline_offer_accept_p95_target_ms) {
    lines.push('# HELP performance_baseline_offer_accept_p95_target_ms Configured baseline target P95 offer accept latency (ms)');
    lines.push('# TYPE performance_baseline_offer_accept_p95_target_ms gauge');
    lines.push(`performance_baseline_offer_accept_p95_target_ms ${metrics.performance_baseline_offer_accept_p95_target_ms}`);
  }
  if (typeof metrics.performance_baseline_match_latency_p95_target_ms === 'number' && metrics.performance_baseline_match_latency_p95_target_ms) {
    lines.push('# HELP performance_baseline_match_latency_p95_target_ms Configured baseline target P95 match latency (ms)');
    lines.push('# TYPE performance_baseline_match_latency_p95_target_ms gauge');
    lines.push(`performance_baseline_match_latency_p95_target_ms ${metrics.performance_baseline_match_latency_p95_target_ms}`);
  }
  if (typeof metrics.performance_baseline_p95_violations_total === 'number') {
    lines.push('# HELP performance_baseline_p95_violations_total Total baseline p95 threshold breaches');
    lines.push('# TYPE performance_baseline_p95_violations_total counter');
    lines.push(`performance_baseline_p95_violations_total ${metrics.performance_baseline_p95_violations_total||0}`);
  }
  // Config reload & feature flag metrics
  if (typeof metrics.config_reloads_total === 'number') {
    c('config_reloads_total', metrics.config_reloads_total, 'Configuration reload operations');
    c('config_reload_changes_total', metrics.config_reload_changes_total||0, 'Total changed keys across reloads');
    c('feature_flag_eval_total', metrics.feature_flag_eval_total||0, 'Feature flag evaluation calls');
    c('feature_flag_enabled_total', metrics.feature_flag_enabled_total||0, 'Feature flag evaluations returning enabled');
    c('feature_flag_defs_total', metrics.feature_flag_defs_total||0, 'Total defined feature flags');
  }
  if (metrics.http_requests_region && Object.keys(metrics.http_requests_region).length) {
    lines.push('# HELP http_requests_region_total HTTP requests per region');
    lines.push('# TYPE http_requests_region_total counter');
    for (const [r,v] of Object.entries(metrics.http_requests_region)) lines.push(`http_requests_region_total{region="${r}"} ${v}`);
  }
  // Admin token issuance counters
  if (typeof metrics.admin_token_issued_total === 'number') {
    c('admin_token_issued_total', metrics.admin_token_issued_total, 'Admin tokens issued');
    c('admin_token_rate_limited_total', metrics.admin_token_rate_limited_total||0, 'Admin token issuance attempts rate limited');
    c('admin_token_issue_attempt_total', metrics.admin_token_issue_attempt_total||0, 'Admin token issuance attempts');
  }
  // Driver availability accuracy gauge
  if (typeof metrics.driver_availability_checks_total === 'number') {
    const checks = metrics.driver_availability_checks_total||0;
    const incorrect = metrics.driver_availability_incorrect_total||0;
    const accuracy = checks ? 1 - (incorrect / checks) : 1;
    lines.push('# HELP driver_availability_accuracy_ratio Driver availability accuracy ratio (1 - incorrect/checks)');
    lines.push('# TYPE driver_availability_accuracy_ratio gauge');
    lines.push(`driver_availability_accuracy_ratio ${accuracy.toFixed(6)}`);
  }
  // Ride request total counter (increment on ride creation elsewhere)
  if (typeof metrics.ride_requests_total === 'number') {
    c('ride_request_total', metrics.ride_requests_total, 'Ride creation requests (attempted)');
  }
  // Cost optimization metrics
  if (typeof metrics.cost_cache_savings_ms_sum === 'number') {
    lines.push('# HELP cost_cache_savings_ms_sum Estimated cumulative ms saved by cache hits');
    lines.push('# TYPE cost_cache_savings_ms_sum counter');
    lines.push(`cost_cache_savings_ms_sum ${metrics.cost_cache_savings_ms_sum||0}`);
    lines.push('# HELP cost_cache_savings_ms_count Number of cache saving observations');
    lines.push('# TYPE cost_cache_savings_ms_count counter');
    lines.push(`cost_cache_savings_ms_count ${metrics.cost_cache_savings_ms_count||0}`);
  }
  if (typeof metrics.cost_cold_start_total === 'number') {
    lines.push('# HELP cost_cold_start_total Estimated cold starts observed');
    lines.push('# TYPE cost_cold_start_total counter');
    lines.push(`cost_cold_start_total ${metrics.cost_cold_start_total||0}`);
  }
  if (typeof metrics.cost_expensive_query_total === 'number') {
    lines.push('# HELP cost_expensive_query_total Queries exceeding cost threshold');
    lines.push('# TYPE cost_expensive_query_total counter');
    lines.push(`cost_expensive_query_total ${metrics.cost_expensive_query_total||0}`);
    lines.push('# HELP cost_expensive_query_ms_sum Total ms across expensive queries');
    lines.push('# TYPE cost_expensive_query_ms_sum counter');
    lines.push(`cost_expensive_query_ms_sum ${metrics.cost_expensive_query_ms_sum||0}`);
  }

  // Offers per assignment histogram (expose as Prom style)
  if (metrics.offers_per_assignment && metrics.offers_per_assignment.length) {
    const total = metrics.offers_per_assignment.reduce((a,b)=>a+b,0);
    const countOPA = metrics.offers_per_assignment.length;
    const b = metrics.offers_per_assignment_buckets;
    lines.push('# TYPE ride_offers_per_assignment histogram');
    // cumulative conversion
    const ordered = [
      { le: '1', v: b.le1 },
      { le: '2', v: b.le2 },
      { le: '3', v: b.le3 },
      { le: '5', v: b.le5 },
      { le: '8', v: b.le8 },
      { le: '+Inf', v: b.le8 + b.gt8 }
    ];
    let cum = 0;
    for (const entry of ordered) { cum += entry.v; lines.push(`ride_offers_per_assignment_bucket{le="${entry.le}"} ${cum}`); }
    lines.push(`ride_offers_per_assignment_sum ${total}`);
    lines.push(`ride_offers_per_assignment_count ${countOPA}`);
  }
  // Cascade latency histogram (if recorded)
  if (metrics.cascade_latency_ms && metrics.cascade_latency_ms.length) {
    const sumC = metrics.cascade_latency_ms.reduce((a,b)=>a+b,0);
    const countC = metrics.cascade_latency_ms.length;
    const bC = metrics.buckets_cascade_latency || { lt1s:0, lt3s:0, lt10s:0, lt30s:0, gte30s:0 };
    const orderedC = [
      { le:'1', v:bC.lt1s }, { le:'3', v:bC.lt3s }, { le:'10', v:bC.lt10s }, { le:'30', v:bC.lt30s }, { le:'+Inf', v:bC.gte30s }
    ];
    lines.push('# TYPE ride_cascade_latency_seconds histogram');
    let cumC=0; for (const o of orderedC) { cumC+=o.v; lines.push(`ride_cascade_latency_seconds_bucket{le="${o.le}"} ${cumC}`); }
    lines.push(`ride_cascade_latency_seconds_sum ${sumC/1000}`);
    lines.push(`ride_cascade_latency_seconds_count ${countC}`);
  }
  function cIf(name, val, help) { if (typeof val === 'number') { lines.push(`# HELP ${name} ${help||name}`); lines.push(`# TYPE ${name} counter`); lines.push(`${name} ${val}`); } }
  cIf('ride_cascade_declines_total', metrics.cascade_declines_total, 'Total driver declines in cascades');
  cIf('ride_cascade_timeouts_total', metrics.cascade_timeouts_total, 'Total offer expiries (timeouts) in cascades');
  cIf('ride_cascade_completed_total', metrics.cascade_completed_total, 'Total cascades ending in assignment');
  cIf('ride_cascade_exhausted_total', metrics.cascade_exhausted_total, 'Total cascades that exhausted candidates without assignment');
  return lines.join('\n');
}
module.exports.asPrometheus = asPrometheus;

// Recording helpers (moved outside asPrometheus for export visibility)
function recordPaymentInitToCapture(ms) {
  if (!metrics._latencyHistosEnabled) return;
  boundedPush(metrics.payment_latency_init_to_capture_ms, ms, MAX_LAT_SAMPLES);
  if (ms < 1000) metrics.buckets_payment_init_to_capture.lt1s++; else if (ms < 5000) metrics.buckets_payment_init_to_capture.lt5s++; else if (ms < 30000) metrics.buckets_payment_init_to_capture.lt30s++; else if (ms < 120000) metrics.buckets_payment_init_to_capture.lt120s++; else metrics.buckets_payment_init_to_capture.gte120s++;
}
function recordPaymentCaptureToRefund(ms) {
  if (!metrics._latencyHistosEnabled) return;
  boundedPush(metrics.payment_latency_capture_to_refund_ms, ms, MAX_LAT_SAMPLES);
  if (ms < 1000) metrics.buckets_payment_capture_to_refund.lt1s++; else if (ms < 5000) metrics.buckets_payment_capture_to_refund.lt5s++; else if (ms < 30000) metrics.buckets_payment_capture_to_refund.lt30s++; else if (ms < 120000) metrics.buckets_payment_capture_to_refund.lt120s++; else metrics.buckets_payment_capture_to_refund.gte120s++;
}
function recordEventBusPublishLatency(ms) {
  if (!metrics._latencyHistosEnabled) return;
  boundedPush(metrics.event_bus_publish_latency_ms, ms, MAX_LAT_SAMPLES);
  if (ms < 10) metrics.buckets_event_bus_publish_latency.lt10ms++; else if (ms < 50) metrics.buckets_event_bus_publish_latency.lt50ms++; else if (ms < 200) metrics.buckets_event_bus_publish_latency.lt200ms++; else if (ms < 1000) metrics.buckets_event_bus_publish_latency.lt1000ms++; else metrics.buckets_event_bus_publish_latency.gte1000ms++;
}
module.exports.recordPaymentInitToCapture = recordPaymentInitToCapture;
module.exports.recordPaymentCaptureToRefund = recordPaymentCaptureToRefund;
module.exports.recordEventBusPublishLatency = recordEventBusPublishLatency;
// Re-attach helper exports in case module.exports reassignment earlier overwrote function references
module.exports.isLatencyHistosEnabled = isLatencyHistosEnabled;
module.exports.setLatencyHistosEnabled = setLatencyHistosEnabled;
