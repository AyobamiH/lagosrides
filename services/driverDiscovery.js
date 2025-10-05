const Driver = require('../models/Driver');
const redis = require('./redisClient');
const logger = require('./logger');
const metrics = require('./metrics');

// Redis geo mirror notes:
//   We maintain a GEOSET 'drivers:locations' of (lng, lat, driverId) elsewhere (e.g., when driver location updates land).
//   For warm start performance we may want to pre-hydrate a working set of recent active drivers into memory.
//   This module now exposes a warmup function and lean/projection optimized queries.

// In-memory cache (optional) for a quick warm layer (driverId -> minimal doc) with TTL.
const MEMORY_TTL_MS = parseInt(process.env.DRIVER_MEMORY_TTL_MS || '45000', 10); // shorter default 45s for fresher geo results (Phase 3)
const memoryCache = new Map(); // id -> { doc, expires }
let memoryLruMax = parseInt(process.env.DRIVER_MEMORY_LRU_MAX || '1000', 10);

function enforceLRU() {
  if (memoryCache.size <= memoryLruMax) return;
  // Simple LRU: oldest expiration first (iterate & sort minimal subset)
  const entries = Array.from(memoryCache.entries());
  entries.sort((a,b) => a[1].expires - b[1].expires);
  const removeCount = entries.length - memoryLruMax;
  for (let i=0; i<removeCount; i++) { memoryCache.delete(entries[i][0]); metrics.driver_cache_evictions_total = (metrics.driver_cache_evictions_total||0)+1; }
}

function cachePut(d) {
  memoryCache.set(d._id.toString(), { doc: d, expires: Date.now() + MEMORY_TTL_MS });
  enforceLRU();
}
function cacheGet(id) {
  const entry = memoryCache.get(id);
  if (!entry) return null;
  if (entry.expires < Date.now()) { memoryCache.delete(id); return null; }
  return entry.doc;
}

// Warmup: load top N most recently active available drivers into memory cache.
async function warmupDriverIndex(limit = 200) {
  try {
    const docs = await Driver.find({ isAvailable: true })
      .sort({ lastActiveAt: -1 })
      .limit(limit)
      .select('_id location rating lastActiveAt productTypes isAvailable')
      .lean({ getters: false, virtuals: false });
    for (const d of docs) { cachePut(d); metrics.driver_cache_warm_inserts_total = (metrics.driver_cache_warm_inserts_total||0)+1; }
    metrics.driver_cache_warm_size = memoryCache.size;
  metrics.driver_cache_warm_capacity = memoryLruMax;
    logger.info('driver_warmup_completed', { count: docs.length });
    return docs.length;
  } catch (e) {
    logger.warn('driver_warmup_failed', { error: e.message });
    return 0;
  }
}

/**
 * Hybrid driver discovery.
 * 1. Try Redis geospatial index (fast, in-memory, minimal filtering). Assumes drivers:locations contains members = driverId
 * 2. Fetch limited driver metadata from Mongo for those IDs and apply productType / availability filters.
 * 3. Fallback to Mongo geospatial query if Redis empty.
 * @param {number[]} pickupCoordinates [lng, lat]
 */
async function findNearbyDrivers(pickupCoordinates, productType, radiusKm = 5, limit = 10) {
  const [lng, lat] = pickupCoordinates;
  const radiusMeters = radiusKm * 1000;
  const redisKey = 'drivers:locations';
  try {
    // Attempt Redis geo query via circuit breaker (fast path)
    const { execWithBreaker } = require('./circuitBreaker');
    const members = await execWithBreaker('redis_geo', () => redis.geoRadius(redisKey, lng, lat, radiusMeters, false), { maxRetries:1 });
    if (members && members.length) {
      // members is an array of driverIds
      const ids = members.slice(0, limit);
      // Attempt memory cache fast-path
      const cached = [];
      const missing = [];
      for (const id of ids) {
        const c = cacheGet(id.toString());
        if (c) { cached.push(c); metrics.driver_cache_hits_total = (metrics.driver_cache_hits_total||0)+1; } else { missing.push(id); metrics.driver_cache_misses_total = (metrics.driver_cache_misses_total||0)+1; }
      }
      let fetched = [];
      if (missing.length) {
        fetched = await require('./circuitBreaker').execWithBreaker('mongo_driver_bulk', () => Driver.find({
          _id: { $in: missing },
          isAvailable: true,
          productTypes: productType
        }).select('_id location rating lastActiveAt productTypes isAvailable').lean({ getters: false, virtuals: false }).exec(), { maxRetries:1 });
        for (const f of fetched) cachePut(f);
        for (const _ of fetched) metrics.driver_cache_ondemand_inserts_total = (metrics.driver_cache_ondemand_inserts_total||0)+1;
        metrics.driver_cache_warm_size = memoryCache.size;
  metrics.driver_cache_warm_capacity = memoryLruMax;
      }
      const drivers = [...cached, ...fetched].slice(0, limit);
      // If we got some drivers from Redis path return them
      if (drivers.length) return drivers;
    }
  } catch (err) {
    console.error('Redis driver discovery error (falling back to Mongo):', err.message);
  }

  // Fallback: Mongo geospatial query
  const criteria = { isAvailable: true };
  if (productType) { criteria.productTypes = productType; }
  const fallback = await require('./circuitBreaker').execWithBreaker('mongo_driver_geo', () => Driver.find(criteria).where('location').near({
    center: { type: 'Point', coordinates: pickupCoordinates },
    maxDistance: radiusMeters,
    spherical: true
  }).select('_id location rating lastActiveAt productTypes isAvailable').limit(limit).lean({ getters: false, virtuals: false }).exec(), { maxRetries:1 });
  for (const f of fallback) { cachePut(f); metrics.driver_cache_ondemand_inserts_total = (metrics.driver_cache_ondemand_inserts_total||0)+1; }
  metrics.driver_cache_warm_size = memoryCache.size;
  metrics.driver_cache_warm_capacity = memoryLruMax;
  return fallback;
}

/**
 * @param {{max?:number, clear?:boolean}} opts
 */
function configureCache(opts = {}) {
  const { max, clear } = opts;
  if (typeof max === 'number' && max > 0) { memoryLruMax = max; enforceLRU(); metrics.driver_cache_warm_capacity = memoryLruMax; }
  if (clear) { memoryCache.clear(); metrics.driver_cache_warm_size = 0; }
}

module.exports = { findNearbyDrivers, warmupDriverIndex, _configureCache: configureCache };
module.exports._debugCache = () => ({ size: memoryCache.size, max: memoryLruMax, evictions: metrics.driver_cache_evictions_total });
