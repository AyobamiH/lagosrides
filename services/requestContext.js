const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();

function runWithContext(ctx, fn) { return als.run(ctx, fn); }
function getContext() { return als.getStore() || {}; }
function mergeContext(fields) {
	const current = getContext();
	const next = { ...current, ...fields };
	als.enterWith(next);
	return next;
}

module.exports = { runWithContext, getContext, mergeContext };