// Simple registry to track intervals/timeouts for cleanup in tests
const handles = [];
function register(h) { if (h && typeof h.hasRef === 'function') handles.push(h); }
function clearAll() { for (const h of handles) { try { clearInterval(h); clearTimeout(h); } catch(_) {} } handles.length = 0; }
module.exports = { register, clearAll };
