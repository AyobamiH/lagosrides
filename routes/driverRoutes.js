const express = require('express');
const router = express.Router();
const driverController = require('../controllers/driverController');
// Use exported auth() middleware (ensureDriverAuth previously referenced did not exist)
const { auth } = require('../middleware/auth');

// Public driver auth endpoints
router.post('/signup', driverController.signup);
router.post('/login', driverController.login);

const { middleware: rateLimit } = require('../services/rateLimit');

// Protected driver endpoints
router.get('/me', auth('driver'), driverController.me);
// KYC submission requires dedicated scope so that future tokens without it cannot self-upgrade
router.post('/onboard/kyc', auth('driver', { scopes: ['driver:kyc:submit'] }), driverController.onboardKyc);
// Admin/ops approval (role may be ops/admin with scope driver:kyc:approve)
router.post('/onboard/kyc/approve', auth(null, { scopes: ['driver:kyc:approve'] }), driverController.approveKyc);
router.get('/availability', auth('driver'), driverController.availability);
// Driver self availability toggle
router.post('/availability', auth('driver'), driverController.setAvailabilitySelf);
// Manual assign is an ops/internal action: require specialized scope (role-agnostic)
router.post('/assign', auth(null, { scopes: ['ride:assign:manual'] }), driverController.manualAssign);
router.patch('/location', auth('driver', { scopes: ['driver:position:update'] }), rateLimit({ keyBuilder: (req) => `driver_loc:${req.user.sub}`, limit: 120, windowMs: 60_000, segment:'driver_loc' }), driverController.updateLocation); // replaces /location/stream

module.exports = router;