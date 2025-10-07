require('./env');

// Initialize tracing early (skip in test if deps not installed)
if (process.env.ENABLE_TRACING !== 'false') {
  try { require('./services/tracing').initTracing(); } catch(e) {
    if (process.env.NODE_ENV !== 'test') console.warn('[tracing] init skipped:', e.message);
  }
}
// Auto-instrumentation (OTel) optional
try { require('./observability/autoTracing').init(); } catch(_) {}
// Optional OTEL exporter (formal tracing integration)
try { require('./observability/otel').initOtel(); } catch(_) {}

const express = require('express');
// Load & validate config early (fail fast for missing secrets)
try { require('./services/config').getConfig(); } catch (e) {
  console.error('[config] validation failed:', e.message);
  if (process.env.NODE_ENV === 'production') { process.exit(1); }
}
const mongoose = require('mongoose');
const cors = require('cors');
// Helmet v7+ is ESM-only; support both CJS (v6) and ESM default export patterns
let helmetLib; try { helmetLib = require('helmet'); } catch(_) { helmetLib = null; }
const helmet = helmetLib && (helmetLib.default || helmetLib);
const http = require('http');
const { init: initRealtime, emitRideRequestToDriver, emitRideStatusToRider } = require('./realtime/gateway');
// Central rate limit middleware
const { middleware: rateLimitMw } = require('./services/rateLimit');
const { internalAuth } = require('./middleware/internal');
const logger = require('./services/logger');
const { asPrometheus } = require('./services/metrics');
let promRegistry = null; try { promRegistry = require('./services/metricsRegistry.js'); } catch(_) {}
const { randomUUID } = require('crypto');
const { runWithContext } = require('./services/requestContext');
const { beginDrain, isDraining, markStarted } = require('./services/lifecycle');
const { reloadConfig, onConfigChange } = require('./services/config');
// Track dynamic config reload metrics
try { onConfigChange(ev => { try { const m = require('./services/metrics'); m.config_reloads_total = (m.config_reloads_total||0)+1; m.config_reload_changes_total = (m.config_reload_changes_total||0)+Object.keys(ev.changed||{}).length; } catch(_){} }); } catch(_) {}
// Phase 2 background observers (lazy load so they initialize once)
try { require('./services/performanceBaseline'); } catch(_) {}
try { require('./services/eventLoopLag'); } catch(_) {}
// Start Phase 3 SLO evaluator (lightweight)
try { require('./services/slo').startSloEvaluator(); } catch(_) {}
// (Normalization helpers now used inside controllers rather than index)

const app = express();
app.use(express.json({ limit: '64kb' }));
// Lightweight OpenAPI-based input validation (non-blocking if spec not loaded)
try { const { openapiValidate } = require('./middleware/openapiValidator'); app.use(openapiValidate()); } catch(_) {}

// Hardened security headers (if helmet available)
if (typeof helmet === 'function') {
  const cspDefault = process.env.CSP_DEFAULT_SRC || "'self'";
  const hstsMaxAge = parseInt(process.env.HSTS_MAX_AGE || '15552000',10);
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: [cspDefault],
        scriptSrc: ["'self'","'unsafe-inline'"].concat((process.env.CSP_SCRIPT_SRC||'').split(',').filter(Boolean)),
        connectSrc: (function(){
          const extras = (process.env.CSP_CONNECT_SRC||'').split(',').map(s=>s.trim()).filter(Boolean);
          const base = ["'self'"];
          if (!extras.length && process.env.NODE_ENV !== 'production') {
            // Allow OSM tile subdomains during development
            base.push('https://*.tile.openstreetmap.org');
          } else {
            base.push(...extras);
          }
          return base;
        })(),
        // Allow images from self, data/blob, and optional overrides. In dev, include OSM tiles and unpkg for Leaflet icons.
        imgSrc: (function(){
          const extras = (process.env.CSP_IMG_SRC||'').split(',').map(s=>s.trim()).filter(Boolean);
          const base = ["'self'","data:","blob:"];
          if (!extras.length && process.env.NODE_ENV !== 'production') {
            // Dev-friendly defaults for Leaflet map tiles and marker icons
            base.push('https://*.tile.openstreetmap.org');
            base.push('https://unpkg.com');
          } else {
            base.push(...extras);
          }
          return base;
        })(),
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: []
      }
    },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: { maxAge: hstsMaxAge, preload: true },
    hidePoweredBy: true,
    frameguard: { action: 'deny' }
  }));
}

// Basic global limiter (falls back to central config selection for route-specific)
app.use(rateLimitMw({ keyBuilder: req => req.ip, limit: 2000, windowMs: 15 * 60 * 1000, segment: 'global' }));
// Minimal security headers (subset of helmet)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
// Structured logging + correlation id middleware + basic SLO metrics
app.use((req, res, next) => {
  const rid = req.headers['x-request-id'] || req.headers['x-correlation-id'] || randomUUID();
  res.setHeader('X-Request-Id', rid);
  res.setHeader('X-Correlation-Id', rid);
  const start = Date.now();
  runWithContext({ requestId: rid }, () => {
  /* @ts-ignore runtime logger child shim */
  req.log = logger.child({ requestId: rid });
    try { const metrics = require('./services/metrics'); metrics.http_requests_total = (metrics.http_requests_total||0)+1; } catch(_) {}
    res.on('finish', () => {
      const dur = Date.now() - start;
  // Use pino preferred (object, message) signature for better type compatibility
  req.log.info({ method: req.method, path: req.originalUrl, status: res.statusCode, dur_ms: dur, content_length: res.getHeader('Content-Length') }, 'http_access');
      try {
        const metrics = require('./services/metrics');
  if (res.statusCode >= 500) metrics.http_requests_errors_total = (metrics.http_requests_errors_total||0)+1;
  // Region tag tracking (header X-Region or env DEFAULT_REGION)
  const region = (req.headers['x-region'] || process.env.DEFAULT_REGION || 'unknown').toString();
  const regionMap = metrics.http_requests_region = metrics.http_requests_region || {};
  regionMap[region] = (regionMap[region]||0)+1;
        const b = metrics.http_request_duration_buckets = metrics.http_request_duration_buckets || { lt50:0, lt100:0, lt250:0, lt500:0, lt1000:0, gte1000:0 };
        if (dur < 50) b.lt50++; else if (dur < 100) b.lt100++; else if (dur < 250) b.lt250++; else if (dur < 500) b.lt500++; else if (dur < 1000) b.lt1000++; else b.gte1000++;
        metrics.http_request_duration_sum_ms = (metrics.http_request_duration_sum_ms||0)+dur;
        metrics.http_request_duration_count = (metrics.http_request_duration_count||0)+1;
      } catch(_) {}
      try { require('./services/metricsRegistry').bridgeHttpDuration(dur); } catch(_) {}
    });
    next();
  });
});
// Adaptive load shedding (after correlation id to include requestId in logs if shed)
try { app.use(require('./middleware/loadShedding')()); } catch(_) {}
// Attach pino-http (if available) after correlation so it inherits context
app.use(logger.pinoHttpMiddleware());

// Routes above ... existing route registrations
// CORS allowlist (comma-separated in CORS_ALLOWLIST). Dev UX improvement: if unset and not production, allow all.
const allowlist = (process.env.CORS_ALLOWLIST || '').split(',').map(s=>s.trim()).filter(Boolean);
const isDevEnv = process.env.NODE_ENV !== 'production';
// Always allow Vite dev server origins in development to prevent accidental blocks
const isDevViteOrigin = (o) => !!o && isDevEnv && /^(https?:\/\/(localhost|127\.0\.0\.1):(5174|5173))$/.test(o);
// Support wildcard host entries like "*.pages.dev" or "https://*.example.com" in allowlist
function parseCorsAllowlist(raw) {
  const exact = new Set();
  const wildcardHosts = new Set(); // host suffixes without leading *.
  let hasStar = false;
  for (const ent of raw) {
    if (!ent) continue;
    if (ent === '*') { hasStar = true; continue; }
    try {
      if (ent.includes('://')) {
        const u = new URL(ent);
        const host = u.host || '';
        if (host.startsWith('*.')) {
          wildcardHosts.add(host.slice(2));
        } else {
          exact.add(`${u.protocol}//${u.host}`);
        }
      } else if (ent.startsWith('*.')) {
        wildcardHosts.add(ent.slice(2));
      } else if (/^[A-Za-z0-9.-]+(?::\d+)?$/.test(ent)) {
        // Host (optionally with port) without scheme -> treat as wildcard suffix match
        wildcardHosts.add(ent.replace(/^\*\./, ''));
      } else {
        // Fallback to exact comparison against provided string
        exact.add(ent);
      }
    } catch { exact.add(ent); }
  }
  return { exact, wildcardHosts, hasStar };
}
const corsLists = parseCorsAllowlist(allowlist);
function isAllowedOrigin(origin) {
  if (!origin) return true; // same-origin or curl
  if (isDevViteOrigin(origin)) return true;
  if (corsLists.hasStar) return true;
  if (corsLists.exact.has(origin)) return true;
  try {
    const u = new URL(origin);
    const host = u.host || '';
    for (const suffix of corsLists.wildcardHosts) {
      if (host === suffix || host.endsWith('.' + suffix)) return true;
    }
  } catch {}
  return false;
}
app.use(cors({ origin: (origin, cb) => {
  // No Origin header (curl / same-origin) always allowed
  if (!origin) return cb(null, true);
  // Centralized allow evaluation (supports wildcard hosts)
  if (isAllowedOrigin(origin)) return cb(null, true);
  // Empty allowlist: in dev default to allow, in prod block
  if (!allowlist.length) {
    if (process.env.NODE_ENV !== 'production') {
      if (process.env.DEBUG_CORS) console.warn('[cors] allowing all (dev mode, empty allowlist) for origin', origin);
      return cb(null, true);
    }
    if (process.env.DEBUG_CORS) console.warn('[cors] blocked (prod empty allowlist)', origin);
    return cb(new Error('CORS_NOT_ALLOWED'));
  }
  if (process.env.DEBUG_CORS) console.warn('[cors] blocked origin not in allowlist', origin, allowlist);
  return cb(new Error('CORS_NOT_ALLOWED'));
}, credentials: true }));

// Ensure preflight requests receive proper CORS headers including Allow-Origin
app.options('*', cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (isAllowedOrigin(origin)) return cb(null, true);
    if (!allowlist.length) {
      if (process.env.NODE_ENV !== 'production') return cb(null, true);
      return cb(new Error('CORS_NOT_ALLOWED'));
    }
    return cb(new Error('CORS_NOT_ALLOWED'));
  },
  credentials: true
}));

// Turn CORS errors into structured 403 instead of 500
app.use((err, req, res, next) => {
  if (err && err.message === 'CORS_NOT_ALLOWED') {
    try { const metrics = require('./services/metrics'); metrics.cors_blocked_total = (metrics.cors_blocked_total||0)+1; } catch(_) {}
    req.log?.warn({ origin: req.headers.origin }, 'cors_blocked');
    return res.status(403).json({ error: 'cors_blocked' });
  }
  return next(err);
});

// Basic health check route
app.get('/', (req, res) => {
  res.send('Ride-hailing backend API is running');
});

// Ensure preflight never 500s due to downstream route logic
app.options(['/', '/api/*', '/api/v1/*'], (req, res) => {
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type, Authorization');
  res.status(204).end();
});

// v1 domain models (selective local requires)
const Ride = require('./models/Ride');
const User = require('./models/User');
const { estimateRoute } = require('./services/routing');
const { calculateFare } = require('./services/pricing');
const { getSurgeMultiplier } = require('./services/surge');
const { findNearbyDrivers } = require('./services/driverDiscovery');
const { startOfferCascade } = require('./services/offerCascade');
const { debugConnections } = require('./realtime/gateway');
const { auth, signToken, hashPassword } = require('./middleware/auth');
const Driver = require('./models/Driver');
const { normalizePhone } = require('./services/normalization');
const { userSignupSchema, driverSignupSchema, validateJoi } = require('./services/schemas');
const rideQueue = require('./services/queue');
const { rankDrivers } = require('./services/ranking');
const rideRoutes = require('./routes/rideRoutes');
const driverRoutes = require('./routes/driverRoutes');
const feedbackRoutes = require('./routes/feedbackRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const { recoverActiveRides } = require('./services/recovery');
const { startHoldWatchdog } = require('./services/holdWatchdog');
const { startInvariantLoop } = require('./services/invariants');
const { stats: surgeStats, ensureLoaded: ensureSurgeLoaded } = require('./services/surgeVersioned');
const surgeMigration = require('./services/surgeMigration');
// Validation and availability logic handled within controllers
const { warmupDriverIndex } = require('./services/driverDiscovery');
const { startHousekeeping } = require('./services/housekeeping');
// fareAdjustments now used via adjustmentController route

// Simple in-memory metrics (shared)
const metrics = require('./services/metrics');
const userRoutes = require('./routes/userRoutes');
const authRoutes = require('./routes/authRoutes');
const adjustmentRoutes = require('./routes/adjustmentRoutes');
const surgeRoutes = require('./routes/surgeRoutes');
const { configureEventBus, status: eventBusStatus, flushBuffer: flushEventBus } = require('./services/eventBus');
const { setFlag, getFlags } = require('./services/degradation');

// Initialize degradation flags from env (simple pattern NAME_DEGRADED=true)
if (/^true$/i.test(process.env.PRICE_DEGRADED || 'false')) setFlag('pricing','degraded','env PRICE_DEGRADED');
if (/^true$/i.test(process.env.SURGE_DEGRADED || 'false')) setFlag('surge','degraded','env SURGE_DEGRADED');
if (/^true$/i.test(process.env.MATCHING_DEGRADED || 'false')) setFlag('matching','degraded','env MATCHING_DEGRADED');

// Versioned API route mounts
app.use('/api/v1/rides', rideRoutes);
app.use('/api/v1/drivers', driverRoutes);
app.use('/api/v1/feedback', feedbackRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/deliveries', deliveryRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/internal', adjustmentRoutes); // internal adjustments & reversals
app.use('/internal/surge', surgeRoutes); // surge admin endpoints

// Legacy unversioned driver routes expected by some tests (/api/driver/*)
app.use('/api/driver', driverRoutes);

// Lightweight geocoding proxy to avoid client cross-origin calls
app.get('/api/v1/geocode', rateLimitMw({
  keyBuilder: (req) => `geocode:${req.ip}`,
  limit: parseInt(process.env.GEOCODE_RATE_MAX || '90', 10),
  windowMs: parseInt(process.env.GEOCODE_RATE_WINDOW_MS || '60000', 10),
  segment: 'geocode'
}), async (req, res) => {
  try {
    const qRaw = req.query.q;
    const q = Array.isArray(qRaw) ? qRaw[0] : qRaw;
    if (!q || typeof q !== 'string' || !q.trim()) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'q', msg: 'required' }] });
    const limitRaw = req.query.limit;
    const limitStr = Array.isArray(limitRaw) ? (limitRaw[0] || '5') : (limitRaw || '5');
    const limit = Math.max(1, Math.min(10, parseInt(String(limitStr), 10) || 5));
    // Accept 'country' or 'countrycodes' param; default to ng
    const ccRaw = (req.query.country || req.query.countrycodes || 'ng');
    const countrycodes = Array.isArray(ccRaw) ? ccRaw[0] : ccRaw;
    const url = `https://nominatim.openstreetmap.org/search`;
    // Cast to any to avoid ESM/CJS type ambiguity under checkJs
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const axiosAny = /** @type {any} */ (require('axios'));
    const resp = await (axiosAny.get ? axiosAny.get(url, {
      params: { format: 'json', limit, addressdetails: 1, countrycodes, q: q.trim() },
      headers: {
        'User-Agent': process.env.GEOCODE_USER_AGENT || 'ride-hailing-app/1.0 (geocode proxy) ',
        'Accept-Language': req.headers['accept-language'] || 'en',
        'Accept': 'application/json'
      },
      timeout: parseInt(process.env.GEOCODE_TIMEOUT_MS || '8000', 10)
    }) : axiosAny({ method:'GET', url, params: { format: 'json', limit, addressdetails: 1, countrycodes, q: q.trim() }, headers: { 'User-Agent': process.env.GEOCODE_USER_AGENT || 'ride-hailing-app/1.0 (geocode proxy) ', 'Accept-Language': req.headers['accept-language'] || 'en', 'Accept': 'application/json' }, timeout: parseInt(process.env.GEOCODE_TIMEOUT_MS || '8000', 10) }));
    return res.json(resp.data);
  } catch (e) {
    req.log?.warn({ err: e?.message }, 'geocode_proxy_failed');
    return res.status(502).json({ error: 'geocode_failed' });
  }
});

// ------------------ Legacy test-focused endpoints (ported from app.js) ------------------
// NOTE: Retained to avoid breaking existing test suite references. Prefer /api/v1/users/* and /api/v1/auth/* for new clients.

// User signup (rider)
app.post('/api/users/signup', async (req, res) => {
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'phone', msg: 'invalid_phone_format' }] });
    const { error, value } = validateJoi(userSignupSchema, body);
    if (error) return res.status(400).json({ error: 'validation_failed', details: error });
    if (!req.body.password || req.body.password.length < 8) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'password', msg: 'min_length_8' }] });
    const existing = await User.findOne({ phone: value.phone });
    if (existing) return res.status(409).json({ error: 'conflict', field: 'phone' });
    const passwordHash = await hashPassword(req.body.password);
    const u = await User.create({ ...value, passwordHash });
    const token = signToken({ sub: u._id.toString(), role: 'rider', scopes:['ride:create','ride:lifecycle'] });
    return res.status(201).json({ token, userId: u._id });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

// User login (legacy for tests)
app.post('/api/users/login', async (req, res) => {
  try {
    const { phone, password } = req.body || {};
    if (!phone || !password) return res.status(400).json({ error: 'validation_failed' });
    const normPhone = normalizePhone(phone);
    const { registerFailedAttempt, resetAttempts, getAttempt } = require('./services/bruteForce');
    const key = `user:${normPhone}`;
    const user = await User.findOne({ phone: normPhone });
    const { verifyPassword, signToken } = require('./middleware/auth');
    const ok = user && user.passwordHash ? await verifyPassword(password, user.passwordHash) : false;
    if (!ok) {
      const attemptState = await getAttempt(key) || { count:0, lockUntil:0 };
      if (attemptState.lockUntil && attemptState.lockUntil > Date.now()) return res.status(429).json({ error: 'temporarily_locked' });
      const st = await registerFailedAttempt(key);
      return res.status(401).json({ error: 'invalid_credentials', remaining: Math.max(0,5-st.count) });
    }
    await resetAttempts(key);
    const token = signToken({ sub: user._id.toString(), role:'rider', scopes:['ride:create','ride:lifecycle'] });
    return res.json({ token, userId: user._id });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

// Driver signup
app.post('/api/drivers/signup', async (req, res) => {
  try {
    const body = { ...req.body };
    if (body.phone) body.phone = normalizePhone(body.phone);
    if (!body.phone) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'phone', msg: 'invalid_phone_format' }] });
    const { error, value } = validateJoi(driverSignupSchema, body);
    if (error) return res.status(400).json({ error: 'validation_failed', details: error });
    if (!req.body.password || req.body.password.length < 8) return res.status(400).json({ error: 'validation_failed', details: [{ field: 'password', msg: 'min_length_8' }] });
    const existing = await Driver.findOne({ phone: value.phone });
    if (existing) return res.status(409).json({ error: 'conflict', field: 'phone' });
    const passwordHash = await hashPassword(req.body.password);
    const d = await Driver.create({ ...value, passwordHash, isAvailable:true, location:{ type:'Point', coordinates:[0,0] } });
    const token = signToken({ sub: d._id.toString(), role: 'driver', scopes:['ride:lifecycle','driver:position:update'] });
    return res.status(201).json({ token, driverId: d._id });
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

// Quote issuance (stateless pricing)
app.post('/api/pricing/quote', rateLimitMw({ limit: parseInt(process.env.QUOTE_RATE_MAX||'120',10), windowMs: parseInt(process.env.QUOTE_RATE_WINDOW_MS||'60000',10), keyBuilder: req => req.ip, segment:'quote' }), async (req, res) => {
  try {
    const { pickup, dropoff, productType='standard' } = req.body || {};
    if (!pickup || !dropoff || typeof pickup.lat !== 'number' || typeof pickup.lng !== 'number' || typeof dropoff.lat !== 'number' || typeof dropoff.lng !== 'number') {
      return res.status(400).json({ error: 'validation_failed', details: [{ field: 'pickup/dropoff', msg: 'invalid_coordinates' }] });
    }
    const { createQuote } = require('./services/quote');
    const q = createQuote({ pickup, dropoff, productType });
    return res.status(201).json(q);
  } catch (e) { return res.status(500).json({ error: 'internal_error' }); }
});

// Unified ride creation endpoint (reusing controller with quote + cascade logic)
try {
  const rideController = require('./controllers/rideController');
  app.post('/api/v1/ride/request', auth('rider'), rideController.createRideRequest);
} catch (e) {
  console.warn('[init] rideController not loaded, /api/v1/ride/request limited:', e.message);
}
// ----------------------------------------------------------------------------------------

app.get('/internal/metrics', internalAuth, (req, res) => { res.json(metrics); });
app.get('/internal/metrics/prometheus', internalAuth, async (req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  let core=''; try { core = await promRegistry.metricsText(); } catch(_) {}
  res.send(asPrometheus()+"\n"+core);
});
// Rich diagnostics (do not include secrets). Provides quick snapshot for on-call.
app.get('/internal/diagnostics', internalAuth, (req,res)=>{
  const mem = process.memoryUsage();
  let breakers=[]; try { breakers = require('./services/circuitBreaker').listBreakers(); } catch(_) {}
  let cascades = {}; try { const oc = require('./services/offerCascade'); cascades = { active: oc.activeCascadeCount(), sample: oc.listActiveCascadesSummary(10) }; } catch(_) {}
  const metricsRef = require('./services/metrics');
  const diag = {
    uptimeSec: process.uptime().toFixed(1),
    pid: process.pid,
    memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    eventLoopLagMs: metricsRef.event_loop_lag_last_ms||0,
    cascades,
    breakers,
    performance: {
      offerAcceptP50: metricsRef.performance_baseline_offer_accept_p50_ms||0,
      matchLatencyP50: metricsRef.performance_baseline_match_latency_p50_ms||0,
      httpP95: metricsRef.http_request_p95_ms||0
    }
  };
  diag.config = { reloadable: true, lastReload: require('./services/config').getConfigMeta().loadedAt };
  diag.featureFlags = (()=>{ try { return require('./services/featureFlags').listFlags(); } catch(_) { return {}; } })();
  res.json(diag);
});
// Lightweight SLO snapshot endpoint
app.get('/internal/slo', internalAuth, (req,res)=>{
  try {
    const m = require('./services/metrics');
    return res.json({ httpP95: m.http_request_p95_ms||0, sloViolations: m.http_slo_violations_total||0, threshold: parseInt(process.env.HTTP_SLO_P95_MS||'800',10) });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
});
// Dynamic config reload endpoint
app.post('/internal/config/reload', internalAuth, (req,res)=>{
  try {
    const changed = reloadConfig({ onlyReloadables: req.body?.onlyReloadables !== false });
    return res.json({ reloaded: true, changed });
  } catch(e){ return res.status(500).json({ error:'config_reload_failed', message: e.message }); }
});
// Feature flag overrides
app.post('/internal/feature-flags/override', internalAuth, (req,res)=>{
  try {
    const { key, enabled } = req.body||{}; if (!key) return res.status(400).json({ error:'validation_failed', details:[{ field:'key', msg:'required' }] });
    require('./services/featureFlags').overrideFlag(key, !!enabled);
    return res.json({ overridden:true, key, enabled: !!enabled });
  } catch(e){ return res.status(500).json({ error:'internal_error' }); }
});
app.post('/internal/feature-flags/clear', internalAuth, (req,res)=>{
  try { const { key } = req.body||{}; if (!key) return res.status(400).json({ error:'validation_failed' }); require('./services/featureFlags').clearOverride(key); return res.json({ cleared:true, key }); } catch(e){ return res.status(500).json({ error:'internal_error' }); }
});
app.get('/internal/feature-flags', internalAuth, (req,res)=>{ try { return res.json(require('./services/featureFlags').listFlags()); } catch(e){ return res.status(500).json({ error:'internal_error' }); } });
// Public (authenticated user) feature flags subset – exposed under versioned API for UI consumption
app.get('/api/v1/feature-flags', auth(['rider','driver']), (req,res)=>{
  try {
    const svc = require('./services/featureFlags');
    const raw = svc.listFlags();
    // Flatten to simple boolean map for client; percent & override treated as enabled boolean
    const out = {};
    for (const [k,v] of Object.entries(raw||{})) {
      if (typeof v === 'boolean') { out[k] = v; continue; }
      if (v && typeof v === 'object') {
        if ('enabled' in v) out[k] = !!v.enabled; else out[k] = false;
      }
    }
    return res.json(out);
  } catch(e){ return res.status(500).json({ error:'internal_error' }); }
});
// On-demand heap snapshot (guarded)
app.post('/internal/diagnostics/heapdump', internalAuth, async (req,res)=>{
  if (!/true/i.test(process.env.ENABLE_HEAPDUMP||'false')) return res.status(501).json({ error:'heapdump_disabled' });
  try {
  // Optional dependency load using dynamic indirection to avoid static type resolution
  let heapdump; try { const rq = eval('require'); heapdump = rq('heapdump'); } catch { return res.status(500).json({ error:'heapdump_module_missing' }); }
    const file = `heap-${Date.now()}.heapsnapshot`;
    heapdump.writeSnapshot(file);
    return res.json({ written: file });
  } catch(e){ return res.status(500).json({ error:e.message }); }
});
// JWT rotation preview: reveal hashes + sanity verify new secret
app.post('/internal/auth/jwt/rotate/preview', internalAuth, (req,res)=>{
  const { candidate } = req.body||{}; if (!candidate) return res.status(400).json({ error:'validation_failed', details:[{ field:'candidate', msg:'required' }] });
  const crypto = require('crypto');
  const cur = process.env.JWT_SECRET||''; const prev = process.env.JWT_SECRET_PREVIOUS||'';
  const hash = v => crypto.createHash('sha256').update(v).digest('hex');
  return res.json({ currentHash: hash(cur), previousHash: prev? hash(prev): null, candidateHash: hash(candidate) });
});
// JWT apply rotation (expects new secret + optionally keepCurrentAsPrevious flag)
app.post('/internal/auth/jwt/rotate/apply', internalAuth, (req,res)=>{
  const { nextSecret, keepCurrentAsPrevious } = req.body||{}; if (!nextSecret) return res.status(400).json({ error:'validation_failed', details:[{ field:'nextSecret', msg:'required' }] });
  if (nextSecret.length < 24) return res.status(400).json({ error:'weak_secret' });
  // Apply in-process only (ops must persist to env management outside process)
  if (keepCurrentAsPrevious && process.env.JWT_SECRET) process.env.JWT_SECRET_PREVIOUS = process.env.JWT_SECRET;
  process.env.JWT_SECRET = nextSecret;
  return res.json({ rotated:true });
});
// Pricing quote HMAC rotation preview/apply
app.post('/internal/pricing/quote-hmac/preview', internalAuth, (req,res)=>{
  const { candidate } = req.body||{}; if (!candidate) return res.status(400).json({ error:'validation_failed', details:[{ field:'candidate', msg:'required' }] });
  const crypto = require('crypto');
  const cur = process.env.PRICING_QUOTE_HMAC_SECRET||''; const prev = process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET||'';
  const hash = v => crypto.createHash('sha256').update(v).digest('hex');
  return res.json({ currentHash: hash(cur), previousHash: prev? hash(prev): null, candidateHash: hash(candidate) });
});
app.post('/internal/pricing/quote-hmac/apply', internalAuth, (req,res)=>{
  const { nextSecret, keepCurrentAsPrevious } = req.body||{}; if (!nextSecret) return res.status(400).json({ error:'validation_failed' });
  if (nextSecret.length < 24) return res.status(400).json({ error:'weak_secret' });
  if (keepCurrentAsPrevious && process.env.PRICING_QUOTE_HMAC_SECRET) process.env.PRICING_QUOTE_HMAC_PREVIOUS_SECRET = process.env.PRICING_QUOTE_HMAC_SECRET;
  process.env.PRICING_QUOTE_HMAC_SECRET = nextSecret;
  return res.json({ rotated:true });
});
// Event bus DLQ encryption rotation preview/apply
app.post('/internal/event-bus/dlq-encrypt/preview', internalAuth, (req,res)=>{
  const { candidate } = req.body||{}; if (!candidate) return res.status(400).json({ error:'validation_failed' });
  const crypto = require('crypto');
  const cur = process.env.EVENT_BUS_DLQ_ENCRYPT_SECRET||'';
  const hash = v => v? crypto.createHash('sha256').update(v).digest('hex'): null;
  return res.json({ currentHash: hash(cur), candidateHash: hash(candidate) });
});
app.post('/internal/event-bus/dlq-encrypt/apply', internalAuth, (req,res)=>{
  const { nextSecret } = req.body||{}; if (!nextSecret) return res.status(400).json({ error:'validation_failed' });
  if (nextSecret.length < 32) return res.status(400).json({ error:'weak_secret' });
  process.env.EVENT_BUS_DLQ_ENCRYPT_SECRET = nextSecret;
  return res.json({ rotated:true });
});
// Scheduled recovery loop (periodic)
try {
  const { register } = require('./services/intervalRegistry');
  const h = setInterval(()=>{ try { recoverActiveRides().catch(()=>{}); } catch(_){} }, 120000); h.unref?.(); register(h);
} catch(_){ }
app.get('/internal/readiness', (req,res)=>{
  const mongoOk = mongoose.connection.readyState === 1;
  let redisOk = true; try { const redis = require('./services/redisClient'); const st = redis.status(); if (st.enabled && !st.ready && !st.optional) redisOk = false; } catch(_) {}
  if (mongoOk && redisOk) return res.json({ status:'ready', draining:isDraining() });
  return res.status(503).json({ status:'not_ready', mongoOk, redisOk });
});
// Public surge stats (rider side may inspect; keep lightweight)
app.get('/api/v1/pricing/surge-stats', async (req, res) => {
  try { await ensureSurgeLoaded(); } catch(_) {}
  return res.json({ surge: surgeStats() });
});
// Public read-only surge versions list to support DriverPanel overlay
app.get('/api/v1/surge/versions', async (_req, res) => {
  try {
    const SurgeVersion = require('./models/SurgeVersion');
    const docs = await SurgeVersion.find({}).sort({ version: -1 }).lean();
    const versions = docs.map(v => ({ version: v.version, active: !!v.active, gridCells: (v.grid||[]).length, baseMultiplier: v.baseMultiplier || 1 }));
    return res.json(versions);
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
});
app.get('/internal/health', internalAuth, (req, res) => {
  const flags = getFlags();
  const degraded = Object.values(flags).some(f => f.state === 'degraded');
  res.json({ status: degraded ? 'degraded' : 'ok', time: new Date(), pid: process.pid, degradation: flags });
});
app.get('/internal/availability/accuracy', internalAuth, (req, res) => {
  try {
    const m = require('./services/metrics');
    const checks = m.driver_availability_checks_total||0;
    const incorrect = m.driver_availability_incorrect_total||0;
    const accuracy = checks ? 1 - (incorrect/checks) : 1;
    res.json({ checks, incorrect, accuracy });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/internal/event-bus/status', internalAuth, (req, res) => { res.json(eventBusStatus()); });
// Event bus DLQ inspection & requeue
app.get('/internal/event-bus/dlq', internalAuth, (req, res) => {
  try { const { getDlq } = require('./services/eventBus'); return res.json({ size: getDlq().length, items: getDlq().slice(0, 100) }); } catch (e) { return res.status(500).json({ error: e.message }); }
});
app.post('/internal/event-bus/dlq/requeue', internalAuth, async (req, res) => {
  try { const { ids } = req.body || {}; const { requeueDlq } = require('./services/eventBus'); const r = await requeueDlq(ids === 'all' ? 'all' : Array.isArray(ids)? ids: []); return res.json(r); } catch(e) { return res.status(500).json({ error: e.message }); }
});
app.get('/internal/connections', internalAuth, (req, res) => { res.json(debugConnections()); });
app.get('/internal/redis/status', internalAuth, (req, res) => {
  try { const redis = require('./services/redisClient'); return res.json(redis.status()); } catch (e) { return res.status(500).json({ error: e.message }); }
});
app.get('/internal/redis/ping', internalAuth, async (req, res) => {
  try {
    const redis = require('./services/redisClient');
    const st = redis.status();
    if (!st.enabled) return res.json({ enabled:false, ok:true, message:'disabled' });
    const raw = redis.raw && redis.raw();
    if (!raw || !st.ready) return res.status(503).json({ enabled: st.enabled, ready: st.ready, ok:false, message:'client not ready' });
    const pong = await raw.ping?.();
    return res.json({ ok: pong === 'PONG', pong });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});
// Geospatial sanity check using wrapper (GEOADD + GEORADIUS)
app.get('/internal/redis/geo-smoke', internalAuth, async (req, res) => {
  try {
    const redis = require('./services/redisClient');
    const st = redis.status();
    if (!st.enabled) return res.json({ enabled:false, ok:true, message:'disabled' });
    if (!st.ready) return res.status(503).json({ enabled: st.enabled, ready: st.ready, ok:false, message:'client not ready' });
    const lat = parseFloat(String(req.query.lat || '6.5244'));
    const lng = parseFloat(String(req.query.lng || '3.3792'));
    const key = 'smoke:geo:test';
    const member = `driver:${Date.now()%100000}`;
    await redis.geoAdd(key, { longitude: lng, latitude: lat, member });
    const hits = await redis.geoRadius(key, lng, lat, 500, false);
    await redis.pexpire(key, 5000).catch(()=>{});
    return res.json({ ok: Array.isArray(hits), hits: Array.isArray(hits)? hits.length : null });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});
// Admin / ops token issuance (separate security boundary via shared secret, no existing token required)
app.post('/internal/auth/admin/issue', async (req, res) => {
  try { const ctrl = require('./controllers/adminAuthController'); return ctrl.issue(req, res); } catch (e) { return res.status(500).json({ error:'internal_error' }); }
});
// Manual access token revocation by JTI (requires internal auth)
app.post('/internal/auth/token/revoke', internalAuth, async (req, res) => {
// Runtime log level toggle (internal only)
app.post('/internal/log/level', internalAuth, (req, res) => {
  try {
    const { level } = req.body || {};
    if (!level || !['fatal','error','warn','info','debug','trace','silent'].includes(level)) return res.status(400).json({ error:'validation_failed', details:[{ field:'level', msg:'invalid_log_level' }] });
    const lg = require('./services/logger');
    if (lg._setLevel) lg._setLevel(level);
    else if (lg.pinoCore) {
      // @ts-ignore dynamic pino core level assignment (runtime supported)
      lg.pinoCore.level = level;
    } else return res.status(501).json({ error:'not_supported' });
    lg.info('log_level_changed', { level });
    return res.json({ changed:true, level });
  } catch (e) { return res.status(500).json({ error:'internal_error' }); }
});
  try {
    const { jti, expSeconds } = req.body || {};
    if (!jti || !expSeconds) return res.status(400).json({ error:'validation_failed', details:[{ field:'jti|expSeconds', msg:'required' }] });
    const { revokeAccessTokenJti } = require('./middleware/auth');
    await revokeAccessTokenJti(jti, parseInt(expSeconds,10));
    logger.info('token_revoked_manual', { jti });
    return res.json({ revoked:true });
  } catch(e){ return res.status(500).json({ error:'internal_error' }); }
});
// Add a post-trip fare adjustment (prototype internal endpoint)
// (Internal adjustments now mounted via adjustmentRoutes)

// (User auth/profile endpoints moved to /api/v1/users/*)

// (User signup/login/profile moved to /api/v1/users/* controller routes)
// Graceful shutdown on termination signals
['SIGINT','SIGTERM'].forEach(sig => {
  process.on(sig, () => {
    try { beginDrain(); } catch(_) {}
    try {
      const { gracefulShutdown } = require('./services/shutdown');
      gracefulShutdown(sig).then(() => process.exit(0));
    } catch(_) { process.exit(0); }
  });
});

// (Removed legacy unversioned driver/payment/delivery placeholder endpoints now covered by versioned routes)

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGODB_URI;

const server = http.createServer(app);

async function startServer() {
  await mongoose.connect(MONGO_URI);
  // If Redis is required, wait briefly for readiness; exit if not ready in time
  try {
    const redis = require('./services/redisClient');
    const required = process.env.REDIS_MODE && process.env.REDIS_MODE.toLowerCase() === 'required';
    if (required) {
      const maxWait = parseInt(process.env.REDIS_STARTUP_WAIT_MS || '30000', 10);
      const start = Date.now();
      while (Date.now() - start < maxWait) {
        const st = redis.status();
        if (st.ready) break;
        await new Promise(r => setTimeout(r, 500));
      }
      const st = redis.status();
      if (!st.ready) {
        console.error('[startup] Redis required but not ready after wait. Exiting.');
        process.exit(1);
      }
    }
  } catch(_) { /* if redisClient load fails, continue – later ops will error visibly */ }
    // Run pending migrations (best-effort)
    try { const { applyAll } = require('./services/migrations'); await applyAll(); } catch(e) { console.warn('[migrations] apply failed:', e.message); }
    // Configure event bus using env (EVENT_BUS_TYPE, KAFKA_BROKERS, etc.)
    try { configureEventBus({}); } catch(_) {}
    initRealtime(server);
  const recoveryResult = await recoverActiveRides().catch(()=>({ resumed:0 }));
  const resumed = typeof recoveryResult === 'number' ? recoveryResult : (recoveryResult.resumed||0);
    startHoldWatchdog();
    // Warm driver index (non-blocking) after startup
    warmupDriverIndex(parseInt(process.env.DRIVER_WARMUP_LIMIT || '300', 10)).catch(()=>{});
    server.listen(PORT, () => {
  try { logger.info('server_started', { port: PORT, recoveredRides: resumed }); } catch(_) { /* fallback intentionally silent */ }
      try { markStarted(); } catch(_) {}
      startInvariantLoop();
      // Low-priority ops: periodic driver availability spot-check feeding accuracy metric
      try {
        const DriverModel = require('./models/Driver');
        const availInterval = setInterval(async () => {
          try {
            const sample = await DriverModel.find({}).select('_id isAvailable').limit(50).lean();
            if (!sample.length) return;
            const m = require('./services/metrics');
            m.driver_availability_checks_total = (m.driver_availability_checks_total||0) + sample.length;
            const incorrect = sample.filter(d => typeof d.isAvailable !== 'boolean').length;
            m.driver_availability_incorrect_total = (m.driver_availability_incorrect_total||0) + incorrect;
          } catch(_) {}
        }, 300000);
        availInterval.unref?.();
      } catch(_) {}
  startHousekeeping();
  try { require('./services/archiveAuditScheduler').startArchiveAuditScheduler(); } catch(_) {}
      try { surgeMigration.start(); } catch(_) {}
      try { require('./services/outbox').startOutboxLoop(); } catch(_) {}
      // Register central shutdown callbacks (idempotent)
      try {
        const { registerShutdown } = require('./services/shutdown');
        registerShutdown(() => { try { server.close(); } catch(_) {} }, 'http_server');
        registerShutdown(() => { try { require('./realtime/gateway').stop(); } catch(_) {} }, 'realtime_gateway');
        registerShutdown(() => { try { require('./services/holdWatchdog').stopHoldWatchdog(); } catch(_) {} }, 'hold_watchdog');
        registerShutdown(() => { try { require('./services/invariants').stopInvariantLoop(); } catch(_) {} }, 'invariants_loop');
        registerShutdown(() => { try { require('./services/housekeeping').stopHousekeeping(); } catch(_) {} }, 'housekeeping_loop');
        registerShutdown(() => { try { require('./services/archiveAuditScheduler').stopArchiveAuditScheduler(); } catch(_) {} }, 'archive_audit_scheduler');
        registerShutdown(() => { try { require('./services/surgeMigration').stop(); } catch(_) {} }, 'surge_migration');
  registerShutdown(() => { try { require('./services/outbox').stopOutboxLoop(); } catch(_) {} }, 'outbox_loop');
  registerShutdown(() => { try { require('./services/slo').stopSloEvaluator(); } catch(_) {} }, 'slo_evaluator');
        registerShutdown(() => { try { require('./services/offerCascade').stopAllCascades(); } catch(_) {} }, 'offer_cascades');
  registerShutdown(async () => { try { await flushEventBus(); } catch(_) {} }, 'event_bus_flush');
        registerShutdown(async () => { try { if (mongoose.connection.readyState === 1) await mongoose.disconnect(); } catch(_) {} }, 'mongoose_disconnect');
      } catch(_) {}
    });
}

if (process.env.NODE_ENV !== 'test') {
  startServer().catch(err => {
    console.error('MongoDB connection error:', err);
  });
}

module.exports = app;

app.use((req,res,next)=>{ if (isDraining() && req.method !== 'GET') return res.status(503).json({ error:'draining'}); next(); });

app.post('/internal/recovery/run', internalAuth, async (req, res) => {
  try {
    const { dryRun } = req.body || {};
    // Accept optional options object (no-op fields ignored by current stub)
    const result = await recoverActiveRides({ dryRun: !!dryRun });
    return res.json(result);
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

// Serve OpenAPI spec (static placeholder for now)
app.get('/internal/openapi.json', internalAuth, async (req, res) => {
  try {
    const fs = require('fs');
    const path = require('path');
    const yamlPath = path.join(__dirname, 'docs', 'openapi.yaml');
    const text = fs.readFileSync(yamlPath, 'utf8');
    let doc;
    try { const yaml = require('js-yaml'); doc = yaml.load(text); } catch (_) { doc = { error: 'yaml_parse_failed' }; }
    res.json(doc);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Restore an archived ride (for forensic / support use). Not for general production flow.
app.post('/internal/rides/:id/restore', internalAuth, async (req, res) => {
  try {
    const { restoreArchivedRide } = require('./services/restore');
    const result = await restoreArchivedRide(req.params.id);
    if (!result) return res.status(404).json({ error: 'archived_not_found' });
    if (result.conflict) return res.status(409).json({ error: 'ride_already_exists' });
    const metrics = require('./services/metrics');
    if (result.integrityOk === false) metrics.archive_integrity_mismatch = (metrics.archive_integrity_mismatch||0)+1; else metrics.archive_integrity_verified = (metrics.archive_integrity_verified||0)+1;
    return res.json({ restored: true, rideId: result.rideId, integrityOk: result.integrityOk });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Restore an archived payment
app.post('/internal/payments/:id/restore', internalAuth, async (req, res) => {
  try {
    const { restoreArchivedPayment } = require('./services/restore');
    const result = await restoreArchivedPayment(req.params.id);
    if (!result) return res.status(404).json({ error: 'archived_not_found' });
    if (result.conflict) return res.status(409).json({ error: 'payment_already_exists' });
    const metrics = require('./services/metrics');
    // Separate counters for payments
    if (result.integrityOk === false) metrics.payment_archive_integrity_mismatch = (metrics.payment_archive_integrity_mismatch||0)+1; else metrics.payment_archive_integrity_verified = (metrics.payment_archive_integrity_verified||0)+1;
    return res.json({ restored: true, paymentId: result.paymentId, integrityOk: result.integrityOk });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

// Restore an archived delivery
app.post('/internal/deliveries/:id/restore', internalAuth, async (req, res) => {
  try {
    const { restoreArchivedDelivery } = require('./services/restore');
    const result = await restoreArchivedDelivery(req.params.id);
    if (!result) return res.status(404).json({ error: 'archived_not_found' });
    if (result.conflict) return res.status(409).json({ error: 'delivery_already_exists' });
    const metrics = require('./services/metrics');
    if (result.integrityOk === false) metrics.delivery_archive_integrity_mismatch = (metrics.delivery_archive_integrity_mismatch||0)+1; else metrics.delivery_archive_integrity_verified = (metrics.delivery_archive_integrity_verified||0)+1;
    return res.json({ restored: true, deliveryId: result.deliveryId, integrityOk: result.integrityOk });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

// Error handling middleware (must be last)
const errorHandler = require('./middleware/errorHandler');
app.use(errorHandler);

// On-demand archive integrity audit
app.post('/internal/archive/audit', internalAuth, async (req, res) => {
  try {
    const { auditArchivedRides } = require('./services/archiveAudit');
    const limit = parseInt(req.body?.limit || '25', 10);
    const result = await auditArchivedRides({ limit });
    return res.json(result);
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

app.get('/internal/archive/:id/diff', internalAuth, async (req, res) => {
  try {
    const { diffArchivedRide } = require('./services/archiveDiff');
    const result = await diffArchivedRide(req.params.id);
    if (!result) return res.status(404).json({ error: 'archived_not_found' });
    return res.json(result);
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

app.post('/internal/archive/:id/quarantine', internalAuth, async (req, res) => {
  try {
    const { quarantineArchivedRide } = require('./services/archiveDiff');
    const { reason } = req.body || {};
    const result = await quarantineArchivedRide(req.params.id, reason || 'manual_quarantine');
    if (!result) return res.status(404).json({ error: 'archived_not_found' });
    return res.json(result);
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

// On-demand payment reconciliation summary
app.post('/internal/payments/reconcile', internalAuth, async (_req, res) => {
  try {
    const { runPaymentReconciliation } = require('./services/paymentReconciliation');
    const summary = await runPaymentReconciliation({});
    return res.json(summary);
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

// Generic differential diff endpoint (ride|delivery|payment)
app.get('/internal/diff/:kind/:id', internalAuth, async (req, res) => {
  try {
    const { kind, id } = req.params;
    const { diffEntity } = require('./services/diffService');
    const rawLimit = req.query.limit;
    const limitStr = Array.isArray(rawLimit) ? (rawLimit[0] || '250') : (rawLimit || '250');
    const out = await diffEntity(kind, id, { limit: parseInt(String(limitStr), 10) });
    if (!out) return res.status(404).json({ error: 'archived_not_found' });
    return res.json(out);
  } catch (e) {
    if (e.message === 'unsupported_kind') return res.status(400).json({ error: 'unsupported_kind' });
    return res.status(500).json({ error: 'internal_error' });
  }
});
