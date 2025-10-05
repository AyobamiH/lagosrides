// OpenTelemetry tracing stub (no-op fallback)
// Wrap operations in startSpan(name, fn) to enable future instrumentation.
// Later this can be wired to @opentelemetry/api if installed.

function startSpan(name, fn, attrs) {
  const start = Date.now();
  let error;
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(r => { end(name, start, attrs, null); return r; })
                   .catch(e => { error = e; end(name, start, attrs, e); throw e; });
    }
    end(name, start, attrs, null);
    return result;
  } catch (e) {
    error = e; end(name, start, attrs, e); throw e;
  }
}
function end(name, start, attrs, error) {
  // For now just lightweight debug log; swap with actual tracer later.
  if (process.env.TRACE_LOG === '1') {
    const line = { span: name, dur_ms: Date.now()-start, error: error? error.message: undefined, ...attrs };
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(line));
  }
}
module.exports = { startSpan };
