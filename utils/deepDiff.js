// Deep diff utility with path accumulation.
// Produces list of { path, from, to } differences up to a max limit.

function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function diffRecursive(a, b, path, out, limit) {
  if (out.length >= limit) return;
  if (a === b) return;
  // Primitive or type change
  if (!isObject(a) && !Array.isArray(a) && !isObject(b) && !Array.isArray(b)) {
    out.push({ path, from: a, to: b });
    return;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) { out.push({ path, from: a, to: b }); return; }
    const max = Math.max(a.length, b.length);
    for (let i=0;i<max && out.length < limit;i++) {
      const subPath = path ? `${path}[${i}]` : `[${i}]`;
      if (i >= a.length) { out.push({ path: subPath, from: undefined, to: b[i] }); continue; }
      if (i >= b.length) { out.push({ path: subPath, from: a[i], to: undefined }); continue; }
      diffRecursive(a[i], b[i], subPath, out, limit);
    }
    return;
  }
  if (!isObject(a) || !isObject(b)) { out.push({ path, from: a, to: b }); return; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of Array.from(keys).sort()) {
    if (out.length >= limit) break;
    diffRecursive(a[k], b[k], path ? `${path}.${k}` : k, out, limit);
  }
}

function deepDiff(a, b, { limit = 200 } = {}) {
  const out = [];
  diffRecursive(a, b, '', out, limit);
  return out;
}

module.exports = { deepDiff };
