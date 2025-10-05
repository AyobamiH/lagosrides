const { addAdjustment } = require('../services/fareAdjustments');
const { addVersionedAdjustment, reverseAdjustment } = require('../services/adjustmentAudit');

exports.create = async (req, res) => {
  try {
    const { type, amount, currency, note } = req.body || {};
    if (!type || typeof amount !== 'number') return res.status(400).json({ error: 'validation_failed', details:[{ field:'type', msg:'required'},{ field:'amount', msg:'number_required'}] });
    const versioned = (req.query.versioned === 'true');
    const actor = (req.user && req.user.role === 'rider') ? 'rider' : 'internal';
    const result = versioned
      ? await addVersionedAdjustment({ rideId: req.params.id, type, amount, currency, note, actor })
      : await addAdjustment({ rideId: req.params.id, type, amount, currency, note, actor });
    return res.json(result); // status code already coerced by wrapper if rider path
  } catch (e) { return res.status(400).json({ error: e.message }); }
};

exports.reverse = async (req, res) => {
  try {
    const version = parseInt(req.params.version, 10);
    if (isNaN(version)) return res.status(400).json({ error: 'validation_failed', details:[{ field:'version', msg:'number_required'}] });
    const { reason } = req.body || {};
  const actor = (req.user && req.user.role === 'rider') ? 'rider' : 'internal';
  const result = await reverseAdjustment({ rideId: req.params.id, version, reason, actor });
  if (actor === 'rider') return res.json({ reversed: true, ...result });
  return res.json(result);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
};