// Background surge migration job: simulates evolving surge grid versions.
const SurgeVersion = require('../models/SurgeVersion');
const metrics = require('./metrics');
const { loadActive } = require('./surgeVersioned');

let timer = null;
let running = false;

async function installNewVersion() {
  // Determine next version
  const latest = await SurgeVersion.findOne().sort({ version: -1 }).lean();
  const nextVersion = (latest?.version || 0) + 1;
  // Simple synthetic grid: a few bins around 0 with varying multipliers
  const grid = [];
  for (let latBin = 6.4; latBin <= 6.8; latBin += 0.1) {
    for (let lngBin = 3.2; lngBin <= 3.6; lngBin += 0.1) {
      const variance = ((latBin + lngBin) * 13) % 0.7; // pseudo-random
      const mult = 1 + Math.round((variance) * 10) / 10; // 1.0 - 1.7
      grid.push({ latBin: parseFloat(latBin.toFixed(1)), lngBin: parseFloat(lngBin.toFixed(1)), multiplier: mult });
    }
  }
  await SurgeVersion.updateMany({}, { $set: { active: false } });
  await SurgeVersion.create({ version: nextVersion, source: 'ops', grid, baseMultiplier: 1.0, active: true, notes: 'Auto-installed synthetic version' });
  metrics.surge_versions_installed_total = (metrics.surge_versions_installed_total||0)+1;
  await loadActive(true);
}

async function runCycle() {
  if (running) return; running = true;
  try {
    metrics.surge_migration_runs_total = (metrics.surge_migration_runs_total||0)+1;
    // For simplicity, always install a new version each cycle (could diff / condition in real system)
    await installNewVersion();
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('surge_migration_error', e.message);
  } finally { running = false; schedule(); }
}

function schedule() {
  const intervalMs = parseInt(process.env.SURGE_MIGRATION_INTERVAL_MS || '60000', 10); // default 60s
  if (timer) clearTimeout(timer);
  timer = setTimeout(runCycle, intervalMs).unref?.();
}

function start() {
  schedule();
}

function stop() { if (timer) clearTimeout(timer); timer = null; }

module.exports = { start, stop };