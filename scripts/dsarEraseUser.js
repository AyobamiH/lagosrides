#!/usr/bin/env node
// DSAR Erasure Script: anonymize a user record (and driver record if same id) removing PII while preserving referential integrity.
// Usage: node scripts/dsarEraseUser.js <userId> [--dry-run]
require('../env');
const mongoose = require('mongoose');
const User = require('../models/User');
let Driver; try { Driver = require('../models/Driver'); } catch(_) {}
let Payment; try { Payment = require('../models/Payment'); } catch(_) {}
const logger = console;

async function anonymizeUser(user, dryRun) {
  const surrogate = `anon_${user._id.toString().slice(-6)}`;
  const original = { email: user.email, phone: user.phone, name: user.name };
  if (!dryRun) {
    user.email = null;
    user.phone = null;
    user.name = surrogate;
    user.anonymizedAt = new Date();
    await user.save();
  }
  return { surrogate, original };
}

async function main() {
  const id = process.argv[2];
  const dryRun = process.argv.includes('--dry-run');
  if (!id) { console.error('User ID required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const user = await User.findById(id);
  if (!user) { console.error('User not found'); process.exit(2); }
  const driver = Driver ? await Driver.findById(id) : null; // if driver id shares user id scheme
  const result = await anonymizeUser(user, dryRun);
  if (driver) {
    if (!dryRun) {
      driver.phone = null; driver.licenseNumber = null; driver.name = result.surrogate; driver.anonymizedAt = new Date(); await driver.save();
    }
  }
  // Best-effort payment metadata scrub
  if (Payment) {
    if (!dryRun) await Payment.updateMany({ userId: user._id }, { $unset: { 'metadata.payerEmail': '' } });
  }
  logger.log('dsar_erase_user_result', { dryRun, userId: user._id.toString(), surrogate: result.surrogate });
  await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });