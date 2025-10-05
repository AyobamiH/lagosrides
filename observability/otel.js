// Optional OpenTelemetry exporter wiring (Phase 4 formal tracing integration)
// Activated when OTEL_EXPORTER=otlp and @opentelemetry/sdk-trace-node is installed.
// Falls back silently if deps missing.
function initOtel() {
  if ((process.env.OTEL_EXPORTER||'').toLowerCase() !== 'otlp') return false;
  try {
    // Dynamic requires inside single try so a missing package aborts cleanly
    // @ts-ignore optional dependency
    const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
    // @ts-ignore optional dependency
    const { Resource } = require('@opentelemetry/resources');
    // @ts-ignore optional dependency
    const { SemanticResourceAttributes } = require('@opentelemetry/semantic-conventions');
    // @ts-ignore optional dependency
    const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
    // @ts-ignore optional dependency
    const { BatchSpanProcessor, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');
    const provider = new NodeTracerProvider({
      resource: new Resource({
        [SemanticResourceAttributes.SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || 'ride-hailing-api',
        [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: process.env.NODE_ENV || 'development'
      })
    });
    const exporter = new OTLPTraceExporter({
      url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces'
    });
    const useBatch = /^(1|true|yes|batch)$/i.test(process.env.OTEL_USE_BATCH||'true');
    provider.addSpanProcessor(useBatch ? new BatchSpanProcessor(exporter) : new SimpleSpanProcessor(exporter));
    provider.register();
    return true;
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.warn('[otel] init failed:', e.message);
    return false;
  }
}
module.exports = { initOtel };