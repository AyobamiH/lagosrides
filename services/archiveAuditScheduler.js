// Periodic archive audit scheduler
// Uses auditArchivedRides() to verify integrity of random archived samples.
// Skips automatic scheduling during tests unless explicitly enabled.

const metrics = require('./metrics');
const { auditArchivedRides } = require('./archiveAudit');

let timer = null;
let leaderStop = null;

const DEFAULT_INTERVAL_MS = parseInt(process.env.ARCHIVE_AUDIT_INTERVAL_MS || `${15*60*1000}`, 10); // 15m default

async function runArchiveAuditOnce() {
  try {
    const size = parseInt(process.env.ARCHIVE_AUDIT_SAMPLE_SIZE || '50', 10);
    const result = await auditArchivedRides({ limit: size });
    metrics.archive_audit_runs_total = (metrics.archive_audit_runs_total || 0) + 1;
    metrics.archive_audit_last_run_ts = Date.now();
    metrics.archive_audit_last_mismatches = result.mismatched || 0;
    return result;
  } catch (e) {
    metrics.archive_audit_errors_total = (metrics.archive_audit_errors_total || 0) + 1;
    return { error: e.message };
  }
}

function startArchiveAuditScheduler() {
  if (timer || leaderStop) return;
  const skip = process.env.NODE_ENV === 'test' || process.env.DISABLE_ARCHIVE_AUDIT === 'true';
  if (skip) return; // don't auto-start in test environment
  try {
    const { startLeaderLoop } = require('./leaderElection');
    leaderStop = startLeaderLoop('archive_audit', runArchiveAuditOnce, DEFAULT_INTERVAL_MS, { leaseTtlMs: DEFAULT_INTERVAL_MS * 2 });
  } catch (e) {
    timer = setInterval(runArchiveAuditOnce, DEFAULT_INTERVAL_MS);
    timer.unref?.();
    try { require('./intervalRegistry').register(timer); } catch(_) {}
  }
}

function stopArchiveAuditScheduler() { if (timer) clearInterval(timer); timer = null; if (leaderStop) { try { leaderStop(); } catch(_) {} leaderStop = null; } }

module.exports = { startArchiveAuditScheduler, stopArchiveAuditScheduler, runArchiveAuditOnce };