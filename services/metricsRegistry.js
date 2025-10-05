// Minimal Prometheus registry bridging selected metrics.
try {
  const client = require('prom-client');
  const register = new client.Registry();
  client.collectDefaultMetrics({ register });
  const offerAcceptHist = new client.Histogram({ name:'ride_offer_accept_latency_seconds_core', help:'Offer accept latency (core)', buckets:[0.5,1,2,3,5,8,13,21] });
  const matchLatencyHist = new client.Histogram({ name:'ride_match_latency_seconds_core', help:'Match latency (core)', buckets:[0.25,0.5,1,2,3,5,8,13] });
  const httpDuration = new client.Histogram({ name:'http_request_duration_seconds_core', help:'HTTP request duration (core approximation)', buckets:[0.05,0.1,0.25,0.5,1,2,5] });
  const quoteAgeHist = new client.Histogram({ name:'pricing_quote_age_seconds_core', help:'Age of pricing quote when applied', buckets:[5,15,30,60,120] });
  const eventBusLatencyHist = new client.Histogram({ name:'event_bus_publish_latency_seconds_core', help:'Event bus publish latency', buckets:[0.01,0.05,0.2,1,2] });
  register.registerMetric(httpDuration); register.registerMetric(quoteAgeHist); register.registerMetric(eventBusLatencyHist);
  register.registerMetric(offerAcceptHist); register.registerMetric(matchLatencyHist);
  async function metricsText(){ return register.metrics(); }
  function bridgeOfferAcceptLatency(ms){ try { offerAcceptHist.observe(ms/1000); } catch(_){} }
  function bridgeMatchLatency(ms){ try { matchLatencyHist.observe(ms/1000); } catch(_){} }
  function bridgeHttpDuration(ms){ try { httpDuration.observe(ms/1000); } catch(_){} }
  function bridgeQuoteAge(ms){ try { quoteAgeHist.observe(ms/1000); } catch(_){} }
  function bridgeEventBusPublishLatency(ms){ try { eventBusLatencyHist.observe(ms/1000); } catch(_){} }
  module.exports = { metricsText, bridgeOfferAcceptLatency, bridgeMatchLatency, bridgeHttpDuration, bridgeQuoteAge, bridgeEventBusPublishLatency };
} catch { module.exports = { metricsText: async ()=>'', bridgeOfferAcceptLatency: ()=>{}, bridgeMatchLatency: ()=>{}, bridgeHttpDuration: ()=>{}, bridgeQuoteAge: ()=>{}, bridgeEventBusPublishLatency: ()=>{} }; }