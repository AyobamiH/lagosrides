// Tests for METRICS_ENABLE_LATENCY_HISTOS feature flag behavior
const path = require('path');

function loadMetrics(flagValue) {
  // Fresh load (delete from cache to pick up env default only first time)
  delete require.cache[require.resolve('../services/metrics')];
  process.env.METRICS_ENABLE_LATENCY_HISTOS = flagValue;
  const m = require('../services/metrics');
  // Ensure runtime flag matches desired state (in case module had a different initial env earlier in suite)
  if (typeof m.setLatencyHistosEnabled === 'function') m.setLatencyHistosEnabled(flagValue !== 'false');
  if (typeof m._resetLatencyHistoData === 'function') m._resetLatencyHistoData();
  return m;
}

describe('metrics latency histogram feature flag', () => {
  test('disabled flag prevents bucket increments & sample storage', () => {
    const m = loadMetrics('false');
    const { recordOfferAcceptLatency, recordMatchLatency, recordPaymentInitToCapture, recordEventBusPublishLatency, isLatencyHistosEnabled } = require('../services/metrics');
    expect(isLatencyHistosEnabled()).toBe(false);
    recordOfferAcceptLatency(1500);
    recordMatchLatency(900);
    recordPaymentInitToCapture(800);
    recordEventBusPublishLatency(5);
    expect(m.offer_accept_latency_ms.length).toBe(0);
    expect(m.time_to_first_offer_ms.length).toBe(0);
    expect(m.payment_latency_init_to_capture_ms.length).toBe(0);
    expect(m.event_bus_publish_latency_ms.length).toBe(0);
    expect(Object.values(m.buckets_offer_accept).reduce((a,b)=>a+b,0)).toBe(0);
    expect(Object.values(m.buckets_match_latency).reduce((a,b)=>a+b,0)).toBe(0);
  });

  test('enabled flag records samples and increments buckets', () => {
    const m = loadMetrics('true');
    const { recordOfferAcceptLatency, recordMatchLatency, recordPaymentInitToCapture, recordEventBusPublishLatency } = require('../services/metrics');
    recordOfferAcceptLatency(1500); // lt2s bucket
    recordOfferAcceptLatency(6000); // lt10s bucket
    recordMatchLatency(900); // lt1s
    recordMatchLatency(2500); // lt4s
    recordPaymentInitToCapture(800); // lt1s
    recordPaymentInitToCapture(6000); // lt30s
    recordEventBusPublishLatency(5); // lt10ms
    recordEventBusPublishLatency(600); // lt1000ms
    expect(m.offer_accept_latency_ms.length).toBeGreaterThanOrEqual(2);
    expect(m.time_to_first_offer_ms.length).toBeGreaterThanOrEqual(2);
    expect(m.payment_latency_init_to_capture_ms.length).toBeGreaterThanOrEqual(2);
    expect(m.event_bus_publish_latency_ms.length).toBeGreaterThanOrEqual(2);
    expect(m.buckets_offer_accept.lt2s).toBeGreaterThan(0);
    expect(m.buckets_offer_accept.lt10s).toBeGreaterThan(0);
    expect(m.buckets_match_latency.lt1s).toBeGreaterThan(0);
    expect(m.buckets_match_latency.lt4s).toBeGreaterThan(0);
  });
});
