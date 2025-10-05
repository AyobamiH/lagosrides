// @ts-nocheck
// Optional OpenTelemetry auto-instrumentation initializer.
// Enabled if AUTO_TRACING=true. Safe no-op if deps missing.
function init() {
  if (!/^true$/i.test(process.env.AUTO_TRACING || 'false')) return;
  try {
    const { NodeSDK } = require('@opentelemetry/sdk-node');
    const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
    const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
    const exporter = new OTLPTraceExporter({});
    const sdk = new NodeSDK({
      traceExporter: exporter,
      instrumentations: [getNodeAutoInstrumentations({ '@opentelemetry/instrumentation-fs': { enabled: false } })]
    });
    sdk.start().then(()=>{/* started */}).catch(()=>{});
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.warn('[autoTracing] init failed:', e.message);
  }
}
module.exports = { init };