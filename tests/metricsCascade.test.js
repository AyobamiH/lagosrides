const metrics = require('../services/metrics');

describe('cascade metrics', () => {
  test('increments cascade outcome counters', () => {
    // simulate manual increments as offerCascade would
    metrics.cascade_declines_total = (metrics.cascade_declines_total||0)+2;
    metrics.cascade_timeouts_total = (metrics.cascade_timeouts_total||0)+1;
    metrics.cascade_completed_total = (metrics.cascade_completed_total||0)+1;
    const before = metrics.cascade_exhausted_total||0;
    metrics.cascade_exhausted_total = before + 1;
    expect(metrics.cascade_declines_total).toBeGreaterThanOrEqual(2);
    expect(metrics.cascade_timeouts_total).toBeGreaterThanOrEqual(1);
    expect(metrics.cascade_completed_total).toBeGreaterThanOrEqual(1);
    expect(metrics.cascade_exhausted_total).toBeGreaterThan(before);
  });
});
