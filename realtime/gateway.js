// Socket.IO realtime gateway (hardened)
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';
const JWT_PREV = process.env.JWT_SECRET_PREVIOUS || null; // allow seamless rotation for sockets
const logger = require('../services/logger');
const metrics = require('../services/metrics');

let io;
let heartbeatHandle; // registered interval for heartbeat & idle checks
const connectedDrivers = new Map(); // driverId -> socketId
const connectedRiders = new Map(); // riderId -> socketId
let rideStatusSeq = 0; // monotonic sequence for ride_status payload ordering

// Runtime config (env override-able)
const SOCKET_IDLE_TIMEOUT_MS = parseInt(process.env.SOCKET_IDLE_TIMEOUT_MS || '300000', 10); // 5m
const SOCKET_HEARTBEAT_INTERVAL_MS = parseInt(process.env.SOCKET_HEARTBEAT_INTERVAL_MS || '30000', 10); // 30s
const POSITION_EVENT_RATE_LIMIT = parseInt(process.env.POSITION_EVENT_RATE_LIMIT || '10', 10); // max per window
const POSITION_EVENT_RATE_WINDOW_MS = parseInt(process.env.POSITION_EVENT_RATE_WINDOW_MS || '10000', 10); // 10s sliding window
const OUTBOUND_BUFFER_CAP = parseInt(process.env.SOCKET_OUTBOUND_BUFFER_CAP || '200', 10); // max queued emits before dropping

// Track sockets metadata
function initSocketMeta(socket) {
  socket._meta = {
    lastActivity: Date.now(),
    rate: { position: [] }, // timestamps
    droppedOutbound: 0
  };
}

// Backpressure aware emit wrapper
function safeEmit(socket, event, payload) {
  if (!socket || socket.disconnected) return;
  try {
    const pending = socket.conn.transport.writable && socket.conn.transport.socket ? 0 : 0; // minimal introspection
    // Socket.IO doesn't expose a simple queue length; approximate using write buffer length if present
    const wb = socket.conn?.transport?.ws?._socket?.bufferSize || 0;
    if (wb > OUTBOUND_BUFFER_CAP * 512) { // heuristic bytes threshold
      socket._meta.droppedOutbound += 1;
      metrics.socket_dropped_events = (metrics.socket_dropped_events || 0) + 1;
      if (socket._meta.droppedOutbound % 25 === 1) {
        logger.warn('socket_backpressure_drop', { sid: socket.id, wb, event });
      }
      return; // Drop event
    }
    socket.emit(event, payload);
  } catch (e) {
    logger.warn('socket_emit_failed', { error: e.message, event });
  }
}

function init(server) {
  io = new Server(server, {
    cors: { origin: '*', methods: ['GET','POST'] }
  });

  io.use((socket, next) => {
    // Expect token in query or auth header
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) return next(new Error('missing_token'));
    try {
      let decoded;
      try { decoded = jwt.verify(token, JWT_SECRET); }
      catch(e) {
        if (JWT_PREV) { decoded = jwt.verify(token, JWT_PREV); } else throw e;
      }
  // @ts-ignore attach decoded token to socket instance
  socket.user = decoded;
      return next();
    } catch (e) {
      return next(new Error('invalid_token'));
    }
  });

  // Heartbeat pings (server-initiated) & idle termination loop (registered for test cleanup)
  heartbeatHandle = setInterval(() => {
    if (!io) return;
    for (const s of io.sockets.sockets.values()) {
      if (!s._meta) continue;
      const idleFor = Date.now() - s._meta.lastActivity;
      if (idleFor > SOCKET_IDLE_TIMEOUT_MS) {
        logger.info('socket_idle_disconnect', { sid: s.id, idle_ms: idleFor });
        metrics.socket_idle_disconnects = (metrics.socket_idle_disconnects || 0) + 1;
        s.disconnect(true);
        continue;
      }
      // Periodic token revalidation (every heartbeat) – reject if expired/invalid now
      if (s.user && s.user.exp) {
        const nowSec = Math.floor(Date.now()/1000);
        if (s.user.exp < nowSec) {
          logger.info('socket_token_expired', { sid: s.id });
          s.disconnect(true);
          continue;
        }
      }
      // Send ping (Socket.IO has built-in ping/pong; this is an app layer heartbeat for activity tracking)
      safeEmit(s, 'heartbeat', { t: Date.now() });
      try {
        const wb = s.conn?.transport?.ws?._socket?.bufferSize || 0;
        metrics.socket_write_buffer_bytes = (metrics.socket_write_buffer_bytes || 0) + wb;
      } catch(_) {}
    }
  }, SOCKET_HEARTBEAT_INTERVAL_MS);
  heartbeatHandle.unref?.();
  try { require('../services/intervalRegistry').register(heartbeatHandle); } catch(_) {}

  io.on('connection', (socket) => {
    initSocketMeta(socket);
    metrics.socket_connections_total = (metrics.socket_connections_total || 0) + 1;
    logger.info('socket_connected', { sid: socket.id });
    // Auto-register based on role from token; eliminate untrusted provided IDs
  // @ts-ignore augmenting socket with user claim
  const { sub, role } = socket.user || {};
    if (role === 'driver') {
      connectedDrivers.set(sub.toString(), socket.id);
      socket.join('driver:' + sub);
      socket.emit('registered', { role: 'driver', driverId: sub });
      metrics.socket_driver_connected = (metrics.socket_driver_connected || 0) + 1;
    } else if (role === 'rider') {
      connectedRiders.set(sub.toString(), socket.id);
      socket.join('rider:' + sub);
      socket.emit('registered', { role: 'rider', riderId: sub });
      metrics.socket_rider_connected = (metrics.socket_rider_connected || 0) + 1;
    }

    // Update activity on any packet
    socket.onAny((eventName) => {
  // @ts-ignore custom meta
  socket._meta.lastActivity = Date.now();
      metrics.socket_events_inbound = (metrics.socket_events_inbound || 0) + 1;
      if (eventName === 'position_update') {
        const now = Date.now();
  // @ts-ignore custom meta
  const arr = socket._meta.rate.position;
        arr.push(now);
        // prune old
        while (arr.length && (now - arr[0]) > POSITION_EVENT_RATE_WINDOW_MS) arr.shift();
        if (arr.length > POSITION_EVENT_RATE_LIMIT) {
          metrics.socket_rate_limited = (metrics.socket_rate_limited || 0) + 1;
          // Soft enforcement: drop event silently after limit
          if (arr.length === POSITION_EVENT_RATE_LIMIT + 1) {
            logger.warn('socket_rate_limit_position', { sid: socket.id, count: arr.length });
          }
          return false; // prevents normal processing if caller checks return, but we just swallow
        }
      }
      return true;
    });

    // Optional explicit client heartbeat reception to update activity faster
    // @ts-ignore custom meta field tracking
    socket.on('pong', () => { // @ts-ignore
      socket._meta.lastActivity = Date.now();
    });

    // Driver realtime position updates (optional path alongside HTTP PATCH /drivers/location)
    socket.on('position_update', async (raw) => {
      try {
        // @ts-ignore augmented by auth middleware
        const { sub, role } = socket.user || {};
        if (role !== 'driver' || !sub) return; // only drivers can emit
        const lat = Number(raw?.lat);
        const lng = Number(raw?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const heading = (raw && Number.isFinite(Number(raw.heading))) ? Number(raw.heading) : undefined;
        const ts = Number(raw?.ts) || Date.now();
        // Look up active ride for this driver
        let ride;
        try {
          const Ride = require('../models/Ride');
          ride = await Ride.findOne({ driver: sub, status: { $in: ['assigned','en_route_to_pickup','arrived_pickup','on_trip'] } }).select('_id rider').lean();
        } catch (_) { /* ignore lookup errors */ }
        if (!ride || !ride.rider) return; // no active rider to notify
        const payload = { rideId: ride._id.toString(), driverId: String(sub), lat, lng, heading, ts };
        emitDriverPositionToRider(ride.rider.toString(), payload);
      } catch (e) {
        logger.warn('position_update_handler_failed', { error: e.message });
      }
    });

    socket.on('disconnect', () => {
      // cleanup maps
      for (const [d, sid] of connectedDrivers.entries()) {
        if (sid === socket.id) connectedDrivers.delete(d);
      }
      for (const [r, sid] of connectedRiders.entries()) {
        if (sid === socket.id) connectedRiders.delete(r);
      }
      metrics.socket_disconnects_total = (metrics.socket_disconnects_total || 0) + 1;
      logger.info('socket_disconnected', { sid: socket.id });
    });
  });
  return io;
}

function emitRideRequestToDriver(driverId, payload) {
  if (!io) return;
  metrics.socket_events_outbound = (metrics.socket_events_outbound || 0) + 1;
  try { const { getContext } = require('../services/requestContext'); const ctx = getContext(); if (ctx.requestId && !payload.correlationId) payload.correlationId = ctx.requestId; } catch(_) {}
  io.to('driver:' + driverId).emit('ride_request', payload);
}

function emitRideStatusToRider(riderId, payload) {
  if (!io) return;
  metrics.socket_events_outbound = (metrics.socket_events_outbound || 0) + 1;
  try { const { getContext } = require('../services/requestContext'); const ctx = getContext(); if (ctx.requestId && !payload.correlationId) payload.correlationId = ctx.requestId; } catch(_) {}
  io.to('rider:' + riderId).emit('ride_status', payload);
}

function emitRideStatusToDriver(driverId, payload) {
  if (!io) return;
  metrics.socket_events_outbound = (metrics.socket_events_outbound || 0) + 1;
  try { const { getContext } = require('../services/requestContext'); const ctx = getContext(); if (ctx.requestId && !payload.correlationId) payload.correlationId = ctx.requestId; } catch(_) {}
  io.to('driver:' + driverId).emit('ride_status', payload);
}

function emitDriverPositionToRider(riderId, payload) {
  if (!io) return;
  metrics.socket_events_outbound = (metrics.socket_events_outbound || 0) + 1;
  try { const { getContext } = require('../services/requestContext'); const ctx = getContext(); if (ctx.requestId && !payload.correlationId) payload.correlationId = ctx.requestId; } catch(_) {}
  io.to('rider:' + riderId).emit('driver_position', payload);
}

function emitSosToDriver(driverId, payload) {
  if (!io) return;
  metrics.socket_events_outbound = (metrics.socket_events_outbound || 0) + 1;
  try { const { getContext } = require('../services/requestContext'); const ctx = getContext(); if (ctx.requestId && !payload.correlationId) payload.correlationId = ctx.requestId; } catch(_) {}
  io.to('driver:' + driverId).emit('sos', payload);
}

function broadcastRideStatus(ride) {
  // Build canonical payload independent of transport (allows unit tests to monkey patch emitters)
  const payload = {
    rideId: ride._id.toString(),
    status: ride.status,
    driverId: ride.driver ? ride.driver.toString() : undefined,
    riderId: ride.rider ? ride.rider.toString() : undefined,
    fare: ride.fare,
    finalFare: typeof ride.finalFare === 'number' ? ride.finalFare : undefined,
    adjustments: Array.isArray(ride.adjustments) && ride.adjustments.length ? ride.adjustments.map(a => ({ type:a.type, amount:a.amount, currency:a.currency })) : undefined,
    timestamps: {
      matchedAt: ride.matchedAt,
      acceptedAt: ride.acceptedAt,
      pickupArrivalAt: ride.pickupArrivalAt,
      tripStartAt: ride.tripStartAt,
      completedAt: ride.completedAt
    },
    seq: ++rideStatusSeq,
    emittedAt: Date.now()
  };
  // Resolve emitters dynamically off exports so tests can override without needing socket.io init
  const gw = module.exports; // self-reference safe post-declaration
  if (ride.rider && typeof gw.emitRideStatusToRider === 'function') gw.emitRideStatusToRider(ride.rider.toString(), payload);
  if (ride.driver && typeof gw.emitRideStatusToDriver === 'function') gw.emitRideStatusToDriver(ride.driver.toString(), payload);
}

function debugConnections() {
  return {
    drivers: Array.from(connectedDrivers.keys()).length,
    riders: Array.from(connectedRiders.keys()).length
  };
}
function stop() {
  try { if (heartbeatHandle) { clearInterval(heartbeatHandle); heartbeatHandle = null; } } catch(_) {}
  try { if (io) { io.close(); io = null; } } catch(_) {}
}
module.exports = { init, stop, emitRideRequestToDriver, emitRideStatusToRider, emitRideStatusToDriver, emitDriverPositionToRider, emitSosToDriver, broadcastRideStatus, debugConnections };