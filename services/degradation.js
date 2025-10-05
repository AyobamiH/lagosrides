// Graceful degradation flags service
// Usage: setFlag('pricing','degraded','manual toggle due to high latency')
// Read flags via getFlags() and expose via health endpoint.

const flags = {};

function setFlag(domain, state, reason) {
  flags[domain] = { state, reason, at: new Date().toISOString() };
}

function clearFlag(domain) { delete flags[domain]; }

function getFlags() { return { ...flags }; }

function isDegraded(domain) { return flags[domain]?.state === 'degraded'; }

module.exports = { setFlag, clearFlag, getFlags, isDegraded };
