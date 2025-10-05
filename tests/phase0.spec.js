describe('Phase 0 baseline hardening smoke tests', () => {
  afterAll(async () => {
    try { const mongoose = require('mongoose'); await mongoose.connection.close(); } catch(_) {}
    try { const redis = require('../services/redisClient'); await redis.shutdown(); } catch(_) {}
  });
  test('lifecycle draining state toggles', () => {
    const lc = require('../services/lifecycle');
    expect(lc.isDraining()).toBe(false);
    lc.beginDrain();
    expect(lc.isDraining()).toBe(true);
  });

  test('audit logger does not throw', () => {
    const { audit } = require('../services/auditLogger');
    expect(() => audit({ action: 'unit_test_event', actorType:'test', meta:{ foo:'bar' } })).not.toThrow();
  });

  test('metrics latency recording stores sample', () => {
    const metrics = require('../services/metrics');
    const before = metrics.offer_accept_latency_ms.length;
    metrics.recordOfferAcceptLatency(1234);
    const after = metrics.offer_accept_latency_ms.length;
    expect(after).toBe(before + 1);
  });
});
