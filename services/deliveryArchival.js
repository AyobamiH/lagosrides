// Archival logic for deliveries (parity with rides)
const crypto = require('crypto');
const Delivery = require('../models/Delivery');
const ArchivedDelivery = require('../models/ArchivedDelivery');
const { stableStringify } = require('../utils/stableJson');
const metrics = require('./metrics');
const { domainEvents } = require('./events');

const ARCHIVE_DELIVERY_AFTER_DAYS = parseInt(process.env.DELIVERY_ARCHIVE_AFTER_DAYS || '30', 10);
const ARCHIVE_DELIVERY_BATCH_LIMIT = parseInt(process.env.DELIVERY_ARCHIVE_BATCH_LIMIT || '200', 10);
const ARCHIVE_DELIVERY_ENABLED = (process.env.DELIVERY_ARCHIVE_ENABLED || 'false').toLowerCase()==='true';

async function archiveOldDeliveries(now = Date.now()) {
  if (!ARCHIVE_DELIVERY_ENABLED) return 0;
  const cutoff = new Date(now - ARCHIVE_DELIVERY_AFTER_DAYS * 86400000);
  const criteria = { status: { $in: ['delivered','cancelled'] }, updatedAt: { $lt: cutoff } };
  const list = await Delivery.find(criteria).sort({ updatedAt: 1 }).limit(ARCHIVE_DELIVERY_BATCH_LIMIT).lean();
  if (!list.length) return 0;
  const bulkArchive = ArchivedDelivery.collection.initializeUnorderedBulkOp();
  const bulkDelete = Delivery.collection.initializeUnorderedBulkOp();
  const { redactSnapshot } = require('./pii');
  for (const d of list) {
    let snapshot = { ...d };
    delete snapshot._id; delete snapshot.__v;
    const { snapshot: redacted, piiFields, redacted: didRedact, redactionVersion } = redactSnapshot(snapshot);
    snapshot = redacted;
    const json = stableStringify(snapshot);
    const integrityHash = crypto.createHash('sha256').update(json).digest('hex');
    bulkArchive.insert({
      deliveryId: d._id,
      archivedAt: new Date(),
      status: d.status,
      completedAt: d.completedAt || null,
      updatedAt: d.updatedAt,
      data: snapshot,
      integrityHash,
      integrityAlgo: 'sha256',
      integrityVersion: 2,
      canonicalVersion: 2,
      piiFields,
      redacted: didRedact,
      redactionVersion
    });
    bulkDelete.find({ _id: d._id }).deleteOne();
  }
  try {
    await bulkArchive.execute();
    await bulkDelete.execute();
  metrics.deliveries_archived_total = (metrics.deliveries_archived_total||0)+list.length;
  try { require('./logger').info('deliveries_archived', { count: list.length }); } catch(_) {}
  domainEvents.emit('delivery.archive.batch', { count: list.length });
    return list.length;
  } catch (e) {
    metrics.deliveries_archive_failed_total = (metrics.deliveries_archive_failed_total||0)+1;
    return 0;
  }
}

module.exports = { archiveOldDeliveries };
