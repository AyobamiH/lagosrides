// OpenTelemetry tracing setup with optional dependencies; falls back to no-op if packages absent
let otelAvailable = false;
let apiTrace = null;
let NodeTracerProvider, SimpleSpanProcessor, BatchSpanProcessor;
let initialized = false;

function safeRequire() {
  if (otelAvailable) return;
  try {
    ({ NodeTracerProvider } = require('@opentelemetry/sdk-trace-node'));
    ({ SimpleSpanProcessor, BatchSpanProcessor } = require('@opentelemetry/sdk-trace-base'));
    ({ trace: apiTrace } = require('@opentelemetry/api'));
    otelAvailable = true;
  } catch (_) {
    otelAvailable = false;
  }
}

function initTracing() {
  if (initialized) return otelAvailable ? apiTrace.getTracer('ride-hailing') : null;
  safeRequire();
  if (!otelAvailable) { initialized = true; return null; }
  const provider = new NodeTracerProvider();
  const exporterType = process.env.OTEL_EXPORTER || 'console';
  let exporter;
  try {
    if (exporterType === 'otlp-grpc') {
      const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-grpc'); exporter = new OTLPTraceExporter();
    } else if (exporterType === 'otlp-http') {
      const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http'); exporter = new OTLPTraceExporter();
    } else {
      const { ConsoleSpanExporter } = require('@opentelemetry/sdk-trace-node'); exporter = new ConsoleSpanExporter();
    }
  } catch (_) {
    try { const { ConsoleSpanExporter } = require('@opentelemetry/sdk-trace-node'); exporter = new ConsoleSpanExporter(); } catch(_) { exporter = null; }
  }
  if (exporter) {
    const useBatch = process.env.OTEL_USE_BATCH !== 'false';
    provider.addSpanProcessor(useBatch ? new BatchSpanProcessor(exporter) : new SimpleSpanProcessor(exporter));
  }
  provider.register();
  initialized = true;
  return apiTrace.getTracer('ride-hailing');
}

function startSpan(name, fnOrOptions, maybeOptions) {
  const tracer = initTracing();
  if (!tracer) {
    // No-op span emulation
    if (typeof fnOrOptions === 'function') {
      return Promise.resolve().then(() => fnOrOptions()).catch(e => { throw e; });
    }
    return { end() {} };
  }
  // Support pattern startSpan('name', () => {...}, attrs)
  if (typeof fnOrOptions === 'function') {
    const span = tracer.startSpan(name, maybeOptions);
    try {
      const res = fnOrOptions();
      if (res && typeof res.then === 'function') {
        return res.finally(() => span.end());
      }
      span.end();
      return res;
    } catch (e) { span.recordException && span.recordException(e); span.end(); throw e; }
  }
  return tracer.startSpan(name, fnOrOptions);
}

module.exports = { initTracing, startSpan };
