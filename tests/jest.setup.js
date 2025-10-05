process.env.DISABLE_REDIS = 'true';
process.env.REDIS_OPTIONAL = 'true';
process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test'; // ensure components honor test-mode skips

// Provide a default long timeout for async cascades to reduce flakiness
jest.setTimeout(30000);

// Ensure no lingering offer cascade timers keep event loop alive between tests
try {
	const { stopAllCascades } = require('../services/offerCascade');
	afterEach(() => { try { stopAllCascades(); } catch (_) {} });
} catch (_) { /* ignore if module path changes */ }

try {
	const { stopHoldWatchdog } = require('../services/holdWatchdog');
	const { stopInvariantLoop } = require('../services/invariants');
	afterEach(() => { try { stopHoldWatchdog(); } catch(_) {} try { stopInvariantLoop(); } catch(_) {} });
} catch(_) { /* optional */ }

// Global final cleanup to reduce open handles
if (typeof afterAll === 'function') {
	afterAll(() => {
		try { require('../services/housekeeping').stopHousekeeping(); } catch(_) {}
		try { require('../services/intervalRegistry').clearAll(); } catch(_) {}
	});
}
