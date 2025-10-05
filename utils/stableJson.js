// Provides a stable deep-sorted JSON string for integrity hashing.
function sortKeysDeep(o) {
  if (o === null || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map(sortKeysDeep);
  const out = {};
  for (const k of Object.keys(o).sort()) out[k] = sortKeysDeep(o[k]);
  return out;
}
function stableStringify(obj) { return JSON.stringify(sortKeysDeep(obj)); }
module.exports = { stableStringify, sortKeysDeep };
