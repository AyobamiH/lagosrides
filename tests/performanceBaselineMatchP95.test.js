const metrics = require('../services/metrics');
const { evaluateOnce } = require('../services/performanceBaseline');

describe('Performance baseline match latency p95 violations', () => {
  test('increments p95 violation when match latency p95 exceeds target', () => {
    metrics.time_to_first_offer_ms.length = 0;
    for (let i=0;i<100;i++) metrics.time_to_first_offer_ms.push(i*50); // 0..4950 (p95 ~ 4700+)
    process.env.MATCH_LATENCY_P95_TARGET_MS = '2000';
    const before = metrics.performance_baseline_p95_violations_total || 0;
    evaluateOnce();
    expect(metrics.performance_baseline_match_latency_p95_ms).toBeGreaterThan(2000);
    expect(metrics.performance_baseline_p95_violations_total).toBeGreaterThan(before);
  });
});
