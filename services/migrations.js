// Simple migration framework: stores applied versions in Mongo collection.
const mongoose = require('mongoose');
const metrics = require('./metrics');
let MigrationModel;
try {
  const schema = new mongoose.Schema({ key: { type:String, unique:true }, appliedAt: Date, checksum: String });
  MigrationModel = mongoose.models.__Migration || mongoose.model('__Migration', schema);
} catch(_) {}

const migrations = [];
// Register migrations via push({ key, up: async () => {...} }) in code (idempotent if already applied).
function register(m) { migrations.push(m); }

async function applyAll() {
  if (!MigrationModel) return { applied:0 };
  let applied = 0;
  for (const m of migrations) {
    const exists = await MigrationModel.findOne({ key: m.key });
    if (exists) continue;
    try { await m.up(); await MigrationModel.create({ key: m.key, appliedAt: new Date() }); applied++; metrics.migrations_applied_total = (metrics.migrations_applied_total||0)+1; }
    catch(e){ metrics.migrations_failed_total = (metrics.migrations_failed_total||0)+1; throw e; }
  }
  return { applied };
}

module.exports = { register, applyAll };