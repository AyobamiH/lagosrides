const express = require('express');
const router = express.Router();
const authLib = require('../middleware/auth');
const deliveryCtrl = require('../controllers/deliveryController');

// Sender (user) protected routes (rider role not strictly required; token must exist)
function ensureUserAuth(req, res, next) { return authLib.auth(null)(req, res, next); }
router.use(ensureUserAuth);

router.post('/', deliveryCtrl.create);
router.get('/:id', deliveryCtrl.get);
router.patch('/:id', deliveryCtrl.patch);
router.post('/:id/cancel', deliveryCtrl.cancel);

// Driver acceptance endpoint (driver role auth)
router.post('/:id/accept', authLib.auth('driver'), deliveryCtrl.accept);

module.exports = router;