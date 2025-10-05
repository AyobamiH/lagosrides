const express = require('express');
const router = express.Router();
const { upsertVersion, listVersions, uploadOverride } = require('../controllers/surgeController');

// Simple auth gate placeholder: require admin scope if middleware present
router.post('/versions', upsertVersion);
router.get('/versions', listVersions);
// Manual override upload (auto-version bump). Payload: { grid:[{latBin,lngBin,multiplier}], baseMultiplier, notes, activate }
router.post('/override', uploadOverride);

module.exports = router;
