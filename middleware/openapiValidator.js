// Lightweight request validation against OpenAPI spec fragments.
// Strategy: load parsed OpenAPI on first require; build an index of (method+path)-> schema for requestBody + params + query.
// Only enforces basic type/required constraints (string/number/integer) to avoid heavy deps.
const fs = require('fs');
const path = require('path');
let spec;
try {
  const yaml = require('js-yaml');
  const p = path.join(__dirname, '..', 'docs', 'openapi.yaml');
  const raw = fs.readFileSync(p, 'utf8');
  spec = yaml.load(raw);
} catch (e) {
  spec = null;
}

// Pre-index paths (no advanced templating, simple split matching for {param}).
let index = null;
function buildIndex() {
  if (!spec) return {};
  const idx = {};
  for (const [p, item] of Object.entries(spec.paths || {})) {
    for (const method of Object.keys(item)) {
      const op = item[method];
      if (!op || !op.requestBody) continue;
      const key = method.toUpperCase() + ' ' + p;
      idx[key] = op.requestBody?.content?.['application/json']?.schema || null;
    }
  }
  return idx;
}
index = buildIndex();

function matchPath(requestPath, specPath) {
  if (requestPath === specPath) return true;
  const rSeg = requestPath.split('/');
  const sSeg = specPath.split('/');
  if (rSeg.length !== sSeg.length) return false;
  for (let i=0;i<rSeg.length;i++) {
    if (sSeg[i].startsWith('{') && sSeg[i].endsWith('}')) continue;
    if (rSeg[i] !== sSeg[i]) return false;
  }
  return true;
}

function findSchema(method, pathName) {
  for (const key of Object.keys(index)) {
    const [m, p] = key.split(' ');
    if (m !== method.toUpperCase()) continue;
    if (matchPath(pathName, p)) return index[key];
  }
  return null;
}

function validateBasic(schema, payload, errors, basePath='') {
  if (!schema) return;
  if (schema.type === 'object' && schema.properties) {
    // required
    const req = schema.required || [];
    for (const r of req) {
      if (payload == null || !(r in payload)) errors.push({ field: basePath + r, msg: 'required' });
    }
    for (const [k, sub] of Object.entries(schema.properties)) {
      if (payload == null || payload[k] == null) continue;
      validateBasic(sub, payload[k], errors, basePath + k + '.');
    }
  } else if (schema.type === 'array') {
    if (Array.isArray(payload)) {
      payload.forEach((v,i) => validateBasic(schema.items, v, errors, basePath + i + '.'));
    } else {
      errors.push({ field: basePath.slice(0,-1), msg: 'expected_array' });
    }
  } else if (schema.type) {
    const t = schema.type;
    if (t === 'number' && typeof payload !== 'number') errors.push({ field: basePath.slice(0,-1), msg: 'type_number' });
    if (t === 'integer' && (!Number.isInteger(payload))) errors.push({ field: basePath.slice(0,-1), msg: 'type_integer' });
    if (t === 'string' && typeof payload !== 'string') errors.push({ field: basePath.slice(0,-1), msg: 'type_string' });
  }
}

function openapiValidate() {
  return (req, res, next) => {
    if (!spec) return next();
    const schema = findSchema(req.method, req.route?.path || req.path);
    if (!schema) return next();
    // Only validate JSON body when provided
    if (req.body && typeof req.body === 'object') {
      const errors = [];
      validateBasic(schema, req.body, errors, '');
      if (errors.length) {
        return res.status(400).json({ error: 'validation_failed', details: errors.slice(0, 20) });
      }
    }
    next();
  };
}

module.exports = { openapiValidate };
