// Surge admin controller: upload/activate a manual surge version
const SurgeVersion = require('../models/SurgeVersion');
const { loadActive } = require('../services/surgeVersioned');
const { httpError } = require('../services/errors');

// Expected payload: { version, baseMultiplier, source, grid:[{latBin,lngBin,multiplier}], activate }
function validateGrid({ baseMultiplier, grid }) {
  const errors = [];
  if (typeof baseMultiplier !== 'number' || baseMultiplier <= 0) errors.push({ field:'baseMultiplier', msg:'positive_number_required' });
  if (baseMultiplier && (baseMultiplier < 0.5 || baseMultiplier > 5)) errors.push({ field:'baseMultiplier', msg:'out_of_range_0.5_5' });
  if (!Array.isArray(grid)) {
    errors.push({ field:'grid', msg:'array_required' });
    return errors;
  }
  if (grid.length > 1000) errors.push({ field:'grid', msg:'too_many_cells_max_1000' });
  const seen = new Set();
  for (let i=0;i<grid.length;i++) {
    const c = grid[i] || {};
    const key = c.latBin+':'+c.lngBin;
    if (seen.has(key)) errors.push({ field:`grid[${i}]`, msg:'duplicate_cell' }); else seen.add(key);
    if (typeof c.latBin !== 'number' || c.latBin < -90 || c.latBin > 90) errors.push({ field:`grid[${i}].latBin`, msg:'lat_out_of_range' });
    if (typeof c.lngBin !== 'number' || c.lngBin < -180 || c.lngBin > 180) errors.push({ field:`grid[${i}].lngBin`, msg:'lng_out_of_range' });
    if (typeof c.multiplier !== 'number') errors.push({ field:`grid[${i}].multiplier`, msg:'number_required' });
    else if (c.multiplier < 0.5 || c.multiplier > 10) errors.push({ field:`grid[${i}].multiplier`, msg:'out_of_range_0.5_10' });
  }
  return errors;
}

exports.upsertVersion = async (req, res, next) => {
  try {
    const { version, baseMultiplier=1.0, source='ops', grid=[], activate=true, notes } = req.body || {};
    const validationErrors = [];
    if (typeof version !== 'number' || version <= 0) validationErrors.push({ field:'version', msg:'positive_number_required' });
    validationErrors.push(...validateGrid({ baseMultiplier, grid }));
    if (validationErrors.length) throw httpError('validation_failed', validationErrors);
    const doc = await SurgeVersion.findOneAndUpdate(
      { version },
      { $set: { baseMultiplier, source, grid, notes }, $setOnInsert: { stats: { appliedCount: 0 } } },
      { upsert: true, new: true }
    );
    if (activate) {
      await SurgeVersion.updateMany({ version: { $ne: version } }, { $set: { active: false } });
      doc.active = true; await doc.save();
      await loadActive(true);
    }
    return res.status(201).json({ version: doc.version, active: doc.active });
  } catch (e) { return next(e); }
};

exports.listVersions = async (_req, res, next) => {
  try {
    const versions = await SurgeVersion.find({}).sort({ version: -1 }).lean();
    return res.json({ versions: versions.map(v => ({ version: v.version, active: v.active, source: v.source, baseMultiplier: v.baseMultiplier, gridCells: (v.grid||[]).length, appliedCount: v.stats?.appliedCount||0 })) });
  } catch(e) { return next(e); }
};

// Upload override without specifying version; auto-increments from latest +1
exports.uploadOverride = async (req, res, next) => {
  try {
    const { grid = [], baseMultiplier = 1.0, notes, activate = true, source='ops' } = req.body || {};
    const validationErrors = validateGrid({ baseMultiplier, grid });
    if (validationErrors.length) throw httpError('validation_failed', validationErrors);
    const latest = await SurgeVersion.findOne({}).sort({ version: -1 }).select('version').lean();
    const nextVersion = (latest?.version || 0) + 1;
    const doc = await SurgeVersion.create({ version: nextVersion, source, grid, baseMultiplier, active: false, notes, stats: { appliedCount: 0 } });
    if (activate) {
      await SurgeVersion.updateMany({ version: { $ne: nextVersion } }, { $set: { active: false } });
      doc.active = true; await doc.save();
      await loadActive(true);
    }
    return res.status(201).json({ version: doc.version, active: doc.active });
  } catch (e) { return next(e); }
};
