// Pricing migration registry
// Allows defining transforms to apply when pricing version increments
// Currently no destructive migration; scaffolding for future formula/component changes.

const migrations = new Map(); // version -> { apply(record) }

function registerMigration(targetVersion, fn) {
  if (typeof fn !== 'function') throw new Error('migration_fn_required');
  migrations.set(targetVersion, { apply: fn });
}

function applyPricingMigrations(record) {
  // record: { pricingVersion, pricing: {...} }
  if (!record || !record.pricing || typeof record.pricing.version !== 'number') return record;
  let currentVersion = record.pricing.version;
  const targetVersions = Array.from(migrations.keys()).filter(v => v > currentVersion).sort((a,b)=>a-b);
  const metrics = require('./metrics');
  for (const v of targetVersions) {
    const m = migrations.get(v);
    if (!m) continue;
    try {
      m.apply(record);
      record.pricing.version = v;
      metrics.pricing_migrations_applied_total = (metrics.pricing_migrations_applied_total||0)+1;
    } catch (e) {
      record.pricing.migrationError = { version: v, message: e.message };
      metrics.pricing_migrations_failed_total = (metrics.pricing_migrations_failed_total||0)+1;
      break;
    }
  }
  return record;
}

// Example (commented) migration template:
// registerMigration(2, (ride) => {
//   // Recalculate pricing components or annotate metadata
//   if (ride.pricing && ride.pricing.components) {
//     ride.pricing.components.migrationNote = 'v2 schema';
//   }
// });

module.exports = { registerMigration, applyPricingMigrations };