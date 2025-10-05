// Lightweight outbound HTTP wrapper that propagates correlation/request ID header
// Usage: const { httpGet, httpPost } = require('./services/httpClient');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { getContext } = require('./requestContext');
const logger = require('./logger');

function request(method, urlStr, opts = {}) {
  const { headers = {}, timeout = 10000, body } = opts;
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const ctx = getContext();
    const corr = ctx.requestId || ctx.correlationId;
    if (corr && !headers['x-request-id']) headers['x-request-id'] = corr;
    const opts = { method, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, headers, timeout };
    const req = lib.request(opts, res => {
      let data = '';
      res.on('data', c => { data += c; if (data.length > 512*1024) { /* guard: stop accumulating huge bodies */ res.destroy(); } });
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('error', err => { logger.warn('http_client_error', { error: err.message, host: u.host }); reject(err); });
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

module.exports = {
  httpGet: (url, opts={}) => request('GET', url, opts),
  httpPost: (url, body, opts={}) => request('POST', url, { ...opts, body, headers: { 'content-type':'application/json', ...(opts.headers||{}) } })
};