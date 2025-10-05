const { execWithBreaker } = require('../services/circuitBreaker');
const { initDb, dropData, closeDb } = require('./testDb');

beforeAll(async () => { await initDb(); });
afterAll(async () => { await closeDb(); });
afterEach(async () => { await dropData(); });

// Force low thresholds for quicker test
const breakerName = 'test_breaker';

describe('Circuit breaker basic open/half-open', () => {
  test('opens after threshold and recovers in half-open', async () => {
    let failures = 0;
    // trigger exactly failureThreshold failures
    for (let i=0;i<3;i++) {
      await expect(execWithBreaker(breakerName, async () => { failures++; throw new Error('fail'); }, { breaker:{ failureThreshold:3, halfOpenAfterMs:120 } })).rejects.toThrow('fail');
    }
    // Subsequent attempt should be circuit_open
    await expect(execWithBreaker(breakerName, async () => 1, { breaker:{ failureThreshold:3, halfOpenAfterMs:120 } })).rejects.toThrow('circuit_open');
    // wait for half-open window
    await new Promise(r => setTimeout(r, 140));
    const val = await execWithBreaker(breakerName, async () => 7, { breaker:{ failureThreshold:3, halfOpenAfterMs:120 } });
    expect(val).toBe(7);
  });
});
