const { validationResult } = require('express-validator');

function handleValidation(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  return res.status(400).json({
    error: 'validation_failed',
    details: errors.array().map(e => ({ field: e.param, msg: e.msg }))
  });
}

module.exports = { handleValidation };