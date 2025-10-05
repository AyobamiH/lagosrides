const { createError } = require('./errorCodes');

function httpError(code, details) {
  return createError(code, details ? { details } : {});
}

function wrapAsync(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = { httpError, wrapAsync };