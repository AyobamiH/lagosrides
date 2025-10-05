const metrics = require('../services/metrics');
const { evaluateOnce } = require('../services/performanceBaseline');

describe('Performance baseline p95 target violations', () => {
  test('increments p95 violation when offer accept p95 exceeds target', () => {
    // Seed samples so that p95 > target
    metrics.offer_accept_latency_ms.length = 0;
    for (let i=0;i<100;i++) metrics.offer_accept_latency_ms.push(i*100); // 0..9900
    process.env.OFFER_ACCEPT_P95_TARGET_MS = '4000'; // target below our p95 ~ 9500
    evaluateOnce();
    expect(metrics.performance_baseline_offer_accept_p95_ms).toBeGreaterThan(4000);
    expect(metrics.performance_baseline_p95_violations_total).toBeGreaterThan(0);
  });
});