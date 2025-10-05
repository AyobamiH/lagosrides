const express = require('express');
const router = express.Router();
const metrics = require('../services/metrics');

// Client RUM ingestion (Phase 3)
router.post('/metrics/rum', express.json({ limit:'50kb' }), (req,res) => {
	try {
		const events = Array.isArray(req.body.events) ? req.body.events : [];
		if (!metrics.rum_navigation_total) {
			metrics.rum_navigation_total = 0;
			metrics.rum_action_total = 0;
			metrics.rum_nav_latency_sum_ms = 0; metrics.rum_nav_latency_count = 0;
			metrics.rum_action_latency_sum_ms = 0; metrics.rum_action_latency_count = 0;
		}
		for (const ev of events) {
			if (ev.type === 'navigation') {
				metrics.rum_navigation_total += 1;
				if (typeof ev.durationMs === 'number') { metrics.rum_nav_latency_sum_ms += ev.durationMs; metrics.rum_nav_latency_count += 1; }
			} else if (ev.type === 'action') {
				metrics.rum_action_total += 1;
				if (typeof ev.durationMs === 'number') { metrics.rum_action_latency_sum_ms += ev.durationMs; metrics.rum_action_latency_count += 1; }
			}
		}
		return res.json({ ok:true, accepted: events.length });
	} catch (e) {
		return res.status(400).json({ error:'bad_rum_payload' });
	}
});
const userController = require('../controllers/userController');
const { auth } = require('../middleware/auth');

// Minimal in-memory auth endpoints rate limiter (per IP) to replace external dependency variability.
const authRateState = new Map(); // ip -> { count, reset }
function authLimiter(req, res, next) {
	const windowMs = 10 * 60 * 1000; // 10 minutes
	const max = 30;
	const now = Date.now();
	const ip = req.ip || 'unknown';
	const rec = authRateState.get(ip) || { count: 0, reset: now + windowMs };
	if (now > rec.reset) { rec.count = 0; rec.reset = now + windowMs; }
	rec.count += 1; authRateState.set(ip, rec);
	if (rec.count > max) {
		const retrySec = Math.max(1, Math.ceil((rec.reset - now) / 1000));
		res.setHeader('Retry-After', String(retrySec));
		return res.status(429).json({ error: 'rate_limited', retryReset: rec.reset });
	}
	return next();
}

router.post('/signup', authLimiter, userController.signup);
router.post('/login', authLimiter, userController.login);
router.get('/profile', auth('rider'), userController.profile);

module.exports = router;