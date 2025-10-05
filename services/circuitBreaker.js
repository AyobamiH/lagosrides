// Simple circuit breaker + retry/backoff wrapper for Redis/Mongo operations
const defaultOpts = {
  failureThreshold: 5,
  halfOpenAfterMs: 30000,
  baseDelayMs: 50,
  maxDelayMs: 2000,
  maxRetries: 3
};

class Breaker {
  constructor(name, opts={}) {
    this.name = name;
    this.opts = { ...defaultOpts, ...opts };
    this.failures = 0;
    this.state = 'closed'; // closed | open | half_open
    this.openedAt = null;
    // metrics / counters
    this.totalFailures = 0;
    this.totalSuccesses = 0;
    this.opens = 0; // number of times transitioned to open
  }
  canAttempt() {
    if (this.state === 'open') {
      if (Date.now() - this.openedAt > this.opts.halfOpenAfterMs) {
        this.state = 'half_open';
        return true;
      }
      return false;
    }
    return true;
  }
  recordSuccess() {
    this.failures = 0;
    if (this.state !== 'closed') this.state = 'closed';
    this.totalSuccesses += 1;
  }
  recordFailure() {
    this.failures += 1;
    this.totalFailures += 1;
    if (this.failures >= this.opts.failureThreshold) {
      this.state = 'open';
      this.openedAt = Date.now();
      this.opens += 1;
    }
  }
}

const breakers = new Map();
function getBreaker(name, opts) {
  if (!breakers.has(name)) breakers.set(name, new Breaker(name, opts));
  return breakers.get(name);
}

async function backoff(attempt, base, max) {
  const delay = Math.min(max, base * Math.pow(2, attempt));
  await new Promise(r => setTimeout(r, delay));
}

async function execWithBreaker(name, fn, opts={}) {
  const br = getBreaker(name, opts.breaker || {});
  if (!br.canAttempt()) throw new Error('circuit_open');
  let attempt = 0;
  // Intentional retry loop with bounded exits via attempt counter
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const res = await fn();
      br.recordSuccess();
      return res;
    } catch (e) {
      const maxRetries = (opts.maxRetries ?? defaultOpts.maxRetries);
      if (attempt >= maxRetries) {
        // Only count breaker failure once per external execWithBreaker invocation after retries exhausted
        br.recordFailure();
        throw e;
      }
      await backoff(attempt, opts.baseDelayMs ?? defaultOpts.baseDelayMs, opts.maxDelayMs ?? defaultOpts.maxDelayMs);
      attempt += 1;
    }
  }
}

function listBreakers() {
  return Array.from(breakers.values()).map(b => ({
    name: b.name,
    state: b.state,
    failures: b.failures,
    totalFailures: b.totalFailures,
    totalSuccesses: b.totalSuccesses,
    opens: b.opens,
    openedAt: b.openedAt
  }));
}

module.exports = { execWithBreaker, listBreakers };
