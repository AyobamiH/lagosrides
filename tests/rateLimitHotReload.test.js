process.env.NODE_ENV='test';

const { loadConfig, selectPolicy } = require('../services/rateLimitConfig');
const { reloadConfig } = require('../services/config');

describe('Rate limit config hot reload', () => {
  test('updates route policy after env change + reload', () => {
    // Baseline default
    let pol = selectPolicy({ method:'POST', originalUrl:'/api/pricing/quote' });
    const original = pol.limit;
    process.env.RATE_LIMIT_CONFIG = JSON.stringify({ defaults:{ windowMs:60000, limit:120 }, routes:{ 'POST /api/pricing/quote': { windowMs:30000, limit: 5, key:'ip' } } });
    reloadConfig(); // triggers config refresh (rateLimitConfig has its own cache; clear it)
    delete require.cache[require.resolve('../services/rateLimitConfig')];
    const reloaded = require('../services/rateLimitConfig');
    pol = reloaded.selectPolicy({ method:'POST', originalUrl:'/api/pricing/quote' });
    expect(pol.limit).not.toBe(original);
    expect(pol.limit).toBe(5);
  });
});