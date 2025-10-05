## Disaster Recovery & Backup/Restore Drill Automation

### Objectives
1. Ensure point-in-time recoverability for operational data (rides, payments, deliveries, archives, DLQ) within defined RPO/RTO.
2. Exercise automated restore quarterly (drill) and record evidence.
3. Protect PII via redaction at archive time and verify integrity (v2 hashing) during drills.

### Data Classes & Strategies
| Data Set | Store | Backup Strategy | Retention | Notes |
|----------|-------|-----------------|-----------|-------|
| Primary Mongo (active rides, payments, deliveries, users, drivers) | MongoDB | Daily logical dump (mongodump) + hourly WAL/oplog capture (if replica set) | 30d full, 7d oplog | Encrypt at rest + in transit |
| Archived Collections (ArchivedRide/Payment/Delivery) | MongoDB | Same as primary (included in dump) | 180d | PII redacted, integrity v2 |
| Event Bus DLQ Persistent Store | MongoDB (dlq collection) | Included in daily dump | 30d | Can purge after replay |
| Metrics / Logs | External (ELK/Prom) | Provider snapshots | 14-30d | Not required for RTO |

### RPO / RTO Targets
| Tier | RPO | RTO |
|------|-----|-----|
| Critical booking, payment state | <= 5 min (oplog) | < 30 min |
| Archived historical | 24h | < 2h |

### Drill Automation Outline
1. Nightly job (CI or cron) triggers snapshot validation: run `node scripts/dr/backupVerify.js`.
2. Monthly full drill: spin ephemeral environment, restore latest dump, run integrity + sample business queries, emit report.
3. Quarterly extended drill: simulate data loss (drop collections), restore from dump + oplog window, diff sample entity counts.

### Integrity v2 Verification
During restore or audit: recompute hash over redacted snapshot (already excludes original `_id`). If mismatch: increment mismatch metric and flag document for quarantine.

### Runbook (Abbreviated)
1. Incident declared (data loss or corruption suspected). Freeze writes if possible.
2. Identify last good timestamp (LTG) from monitoring/alerts.
3. Restore base dump preceding LTG: `mongorestore --oplogReplay --oplogFile oplog.bson --dir dump/`.
4. Run post-restore script: `node scripts/dr/postRestoreValidate.js`.
5. Compare counts vs. pre-incident snapshot; review integrity mismatch metrics.
6. Re-enable traffic progressively (shadow read validation if feasible).

### Metrics & Evidence
- `*_archive_integrity_verified_total`, `*_archive_integrity_mismatch_total` per entity.
- Drill scripts publish JSON artifact with: start/end, duration, counts, mismatches, sample mismatched IDs.

### Security & PII
- Redaction at archival prevents raw PII leakage in long-term snapshots.
- Additional runtime redaction can be enabled by adding paths to `PII_EXTRA_PATHS` env.

### Future Enhancements
- Automated diff against previous drill artifact for trend analysis.
- S3 / cloud snapshot encryption KMS rotation validation.
- Hash chaining for append-only tamper detection of archives.
