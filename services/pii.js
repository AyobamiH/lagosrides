// Utilities for identifying and redacting PII fields before archival
// PII policy (initial): user phone, names, metadata that may contain free-form notes
// Extendable via env PII_EXTRA_PATHS (comma-separated dot paths under root snapshot)

const DEFAULT_PII_PATHS = [
  'user.phone',
  'rider.phone',
  'driver.phone',
  'sender.phone',
  'metadata.cardPan',
  'metadata.cardFingerprint',
  'instructions'
];

function loadExtra() {
  const extra = (process.env.PII_EXTRA_PATHS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return extra;
}

function getPiiPaths() { return [...DEFAULT_PII_PATHS, ...loadExtra()]; }

function redactSnapshot(snapshot, paths = getPiiPaths()) {
  if (!snapshot || typeof snapshot !== 'object') return { snapshot, piiFields: [], redacted: false };
  const piiFound = [];
  for (const p of paths) {
    const segs = p.split('.');
    let ref = snapshot; let parent = null; let lastKey = null;
    for (const s of segs) { parent = ref; lastKey = s; ref = ref ? ref[s] : undefined; if (ref === undefined) break; }
    if (ref !== undefined && parent && lastKey) {
      piiFound.push(p);
      parent[lastKey] = '[REDACTED]';
    }
  }
  return { snapshot, piiFields: piiFound, redacted: piiFound.length > 0, redactionVersion: piiFound.length ? 1 : 0 };
}

module.exports = { getPiiPaths, redactSnapshot };