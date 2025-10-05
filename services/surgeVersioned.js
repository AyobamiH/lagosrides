// Versioned surge service: loads active SurgeVersion document and uses grid lookup
const SurgeVersion = require('../models/SurgeVersion');
const metrics = require('./metrics');

let active = { version: 0, baseMultiplier: 1.0, grid: [], source: 'static', loadedAt: null };
// Simple in-memory cache for cell multiplier lookups keyed by version+latBin+lngBin
const cellCache = new Map();
let loading = null;

function binCoord(v) { return Math.floor(v * 10) / 10; } // 0.1 deg bins

async function loadActive(force=false) {
  if (loading && !force) return loading;
  loading = (async () => {
    const doc = await SurgeVersion.findOne({ active: true }).sort({ version: -1 }).lean();
    if (doc) {
      active = { version: doc.version, baseMultiplier: doc.baseMultiplier, grid: doc.grid || [], source: doc.source, loadedAt: new Date() };
    } else {
      active = { version: 0, baseMultiplier: 1.0, grid: [], source: 'static', loadedAt: new Date() };
    }
    return active;
  })();
  await loading; loading = null; return active;
}

function currentVersion() { return active.version; }

function lookupMultiplier(pickupPoint) {
  if (!pickupPoint || !pickupPoint.coordinates) return active.baseMultiplier;
  const [lng, lat] = pickupPoint.coordinates;
  const latBin = binCoord(lat); const lngBin = binCoord(lng);
  const cacheKey = `${active.version}:${latBin}:${lngBin}`;
  if (cellCache.has(cacheKey)) {
    metrics.surge_cell_cache_hits_total = (metrics.surge_cell_cache_hits_total||0)+1;
    return cellCache.get(cacheKey);
  }
  metrics.surge_cell_cache_misses_total = (metrics.surge_cell_cache_misses_total||0)+1;
  const cell = active.grid.find(c => c.latBin === latBin && c.lngBin === lngBin);
  const mult = cell ? cell.multiplier : active.baseMultiplier;
  // Basic LRU-ish: cap size 5000
  if (cellCache.size > 5000) {
    // delete first inserted key (inefficient but acceptable for prototype)
    const firstKey = cellCache.keys().next().value; cellCache.delete(firstKey);
  }
  cellCache.set(cacheKey, mult);
  metrics.surge_version_applied_total = (metrics.surge_version_applied_total||0)+1;
  if (active.version && active.version > 0) {
    metrics.surge_version_latest_total = (metrics.surge_version_latest_total||0)+1;
    const key = '__surge_applied_buffer';
    global[key] = (global[key] || 0) + 1;
    if (global[key] >= 25) {
      const flushCount = global[key];
      global[key] = 0;
      Promise.resolve().then(async () => {
        try { await SurgeVersion.updateOne({ version: active.version }, { $inc: { 'stats.appliedCount': flushCount }, $set: { 'stats.lastAppliedAt': new Date() } }); } catch(_) {}
      });
    }
  }
  return mult;
}

async function ensureLoaded() { if (active.loadedAt === null) await loadActive(); }

function stats() {
  return {
    activeVersion: active.version,
    source: active.source,
    baseMultiplier: active.baseMultiplier,
    gridCells: active.grid.length,
    loadedAt: active.loadedAt,
    appliedCount: metrics.surge_version_applied_total||0
  };
}

module.exports = { loadActive, ensureLoaded, lookupMultiplier, currentVersion, stats };