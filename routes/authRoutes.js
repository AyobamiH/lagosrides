const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const authCtrl = require('../controllers/authController');

router.post('/refresh', authCtrl.refresh);
router.post('/logout', auth(), authCtrl.logout);

module.exports = router;