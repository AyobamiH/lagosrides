const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const paymentCtrl = require('../controllers/paymentController');

// Only riders (role 'rider') can initiate/view payments currently
router.use(auth('rider', { scopes: ['ride:lifecycle','ride:create'] }));

router.post('/', paymentCtrl.initiate);
router.get('/:paymentId', paymentCtrl.get);
router.post('/:paymentId/capture', paymentCtrl.capture);
router.post('/:paymentId/refund', paymentCtrl.refund);

module.exports = router;