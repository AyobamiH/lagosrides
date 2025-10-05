const express = require('express');
const router = express.Router();
const adjustmentCtrl = require('../controllers/adjustmentController');
const { internalAuth } = require('../middleware/internal');

router.post('/rides/:id/adjustments', internalAuth, adjustmentCtrl.create);
router.post('/rides/:id/adjustments/:version/reverse', internalAuth, adjustmentCtrl.reverse);

module.exports = router;