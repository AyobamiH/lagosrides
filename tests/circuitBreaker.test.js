const { execWithBreaker, listBreakers } = require('../services/circuitBreaker');

// Helper that always rejects until external flag flips

describe('Circuit Breaker behavior', () => {
  test('opens after threshold, blocks, then half-open and recovers', async () => {
    const name = 'test_breaker';
    let shouldFail = true;
    const failingFn = () => {
      if (shouldFail) return Promise.reject(new Error('boom'));
      return Promise.resolve('ok');
    };

    // Force small thresholds/timeouts
    const attempts = [];
    for (let i = 0; i < 5; i++) {
      try { await execWithBreaker(name, failingFn, { breaker: { failureThreshold: 3, halfOpenAfterMs: 200 }, maxRetries: 0 }); } catch (e) { attempts.push(e.message); }
    }
    const afterFailures = listBreakers().find(b => b.name === name);
    expect(afterFailures.state).toBe('open');

    // Next immediate attempt should throw circuit_open without invoking fn
    await expect(execWithBreaker(name, failingFn, { breaker: { failureThreshold: 3, halfOpenAfterMs: 200 }, maxRetries: 0 })).rejects.toThrow('circuit_open');

    // Advance time by waiting > halfOpenAfterMs
    await new Promise(r => setTimeout(r, 210));

    // Half-open attempt still failing keeps it open again
    await expect(execWithBreaker(name, failingFn, { breaker: { failureThreshold: 3, halfOpenAfterMs: 200 }, maxRetries: 0 })).rejects.toThrow('boom');
    let mid = listBreakers().find(b => b.name === name);
    expect(['open','half_open']).toContain(mid.state); // may go open immediately after failure

    // Wait again and then succeed to close
    await new Promise(r => setTimeout(r, 210));
    shouldFail = false;
    const res = await execWithBreaker(name, failingFn, { breaker: { failureThreshold: 3, halfOpenAfterMs: 200 }, maxRetries: 0 });
    expect(res).toBe('ok');
    const final = listBreakers().find(b => b.name === name);
    expect(final.state).toBe('closed');
    expect(final.opens).toBeGreaterThanOrEqual(1);
  }, 10000);
});
