# Migration, coexistence, reconciliation and release plan

The initial audit proposed the DDL below. The implementation rehearsal used isolated local MariaDB copies as recorded at the end of this document. Production scheduling requires a fresh target and schema review.

## Additive metadata proposal

Existing commercial purchase/payment/return tables remain the source recognized by legacy stock/reports. Add metadata in the **same business database** so command, event, source and stock commit together. Do not put idempotency/audit in the separate auth DB or claim a cross-database external transaction.

```sql
CREATE TABLE nx_purchase_document (
  purchase_id INT NOT NULL,
  company_id INT NOT NULL,
  version INT UNSIGNED NOT NULL,
  state VARCHAR(16) NOT NULL,
  last_event_id BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (purchase_id),
  KEY idx_nx_purchase_scope (company_id,purchase_id)
) ENGINE=InnoDB;

CREATE TABLE nx_purchase_event (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id INT NOT NULL,
  purchase_id INT NOT NULL,
  version INT UNSIGNED NOT NULL,
  actor_id INT NOT NULL,
  operation VARCHAR(32) NOT NULL,
  previous_event_id BIGINT UNSIGNED DEFAULT NULL,
  reversal_of BIGINT UNSIGNED DEFAULT NULL,
  source_table VARCHAR(64) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(2000) NOT NULL,
  snapshot_json LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  created_at DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_nx_purchase_revision (purchase_id,version),
  KEY idx_nx_purchase_events (company_id,purchase_id,id),
  CONSTRAINT chk_nx_purchase_event_json CHECK (JSON_VALID(snapshot_json))
) ENGINE=InnoDB;

CREATE TABLE nx_purchase_command (
  company_id INT NOT NULL,
  command_key VARBINARY(128) NOT NULL,
  actor_id INT NOT NULL,
  operation VARCHAR(32) NOT NULL,
  request_hash BINARY(32) NOT NULL,
  purchase_id INT NOT NULL,
  event_id BIGINT UNSIGNED NOT NULL,
  result_json LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  committed_at DATETIME(6) NOT NULL,
  PRIMARY KEY (company_id,command_key),
  KEY idx_nx_purchase_command_doc (company_id,purchase_id),
  CONSTRAINT chk_nx_purchase_result_json CHECK (JSON_VALID(result_json))
) ENGINE=InnoDB;
```

No metadata column is a second inventory balance. State/version facilitate safe UI/correction; current ledger contribution is validated against existing source records. Snapshot JSON retains full line identity, source-line linkage for returns, old/new financial components, price effects and movement deltas. Use UTC audit time with WIB business date/display; choose explicit encoding and no application-sensitive data beyond required audit context. Grant event/command writer SELECT/INSERT only (no UPDATE/DELETE); document metadata needs SELECT/INSERT/UPDATE. Optional immutability triggers rejecting UPDATE/DELETE can supplement grants in a reviewed migration; operational backup/admin access remains audited. Existing legacy broad grants require a technical fence, not a claim that the new least-privilege client restricts old clients.

`nx_purchase_document` starts empty. Do not auto-backfill trusted versions/events for historical rows. A separately reviewed adoption command can capture an identified, reconciled historical document's source state under lock, with provenance and no stock effect. Unadopted history remains readable. An original cost/stock-before timestamp cannot be reconstructed as fact from current values.

## Index proposal and impacts

After duplicate and lock rehearsal, candidate DDL:

```sql
ALTER TABLE db_purchase
  ADD UNIQUE KEY uq_purchase_company_code (company_id,purchase_code),
  ADD KEY idx_purchase_company_date (company_id,purchase_date,id),
  ADD KEY idx_purchase_supplier_status (company_id,supplier_id,purchase_status,id);
ALTER TABLE db_purchaseitems ADD KEY idx_purchase_items_doc (purchase_id,item_id,id);
ALTER TABLE db_purchasepayments ADD KEY idx_purchase_payments_doc (purchase_id,id);
ALTER TABLE db_purchasereturn ADD KEY idx_purchase_returns_doc (purchase_id,id);
ALTER TABLE db_purchaseitemsreturn ADD KEY idx_purchase_return_item (purchase_id,item_id);
```

Separate measured lookup indexes in performance.md are candidates, not an unconditional bundle. Compare actual indexes before creating, record exact names and rollback only indexes created by this rollout. Existing historical orphan rows prevent immediate FK addition; no FK is proposed here. Adding UNIQUE to code has zero duplicate groups in this snapshot, but requires fresh recheck and fenced numbering at execution time. INT/DOUBLE/latin1 types are preserved, with exact monetary computation at the adapter/domain boundary. No bulk recalculation/backfill is needed for these indexes.

| Migration unit | Existing data/backfill | Compatibility / locks / execution impact | Validation / recovery |
|---|---|---|---|
| Metadata tables | Empty initial tables; no historical backfill | Additive names; no change to old reads. DDL commits independently and can take metadata locks; perform outside request transactions | Restore test; schema/grants/JSON/uniqueness tests; keep tables on app rollback if any commands committed |
| Code uniqueness | Must recheck duplicates and blank code/default behavior | Legacy MAX+1 may now receive duplicate errors unless fenced; never apply ahead of numbering/fence rehearsal | Parallel clone test; drop only new constraint before traffic if required and no dependency remains |
| Header/date/supplier/detail indexes | No content changes | Disk/write overhead and table rebuild/metadata lock possible; exact online syntax/algorithm not assumed | Staging EXPLAIN/ANALYZE and mutation throughput before/after; monitor lock window; forward completion or reviewed index drop |
| Price/finance policy projections | New writes only by default | Could change legacy payable/report semantics if field mappings wrong | Approved synthetic fixtures plus historical report comparisons; keep financial writes gated |
| Historical reconciliation | Separate candidate inventory only | No automatic stock or amount overwrite; independent authorization needed for identified rows | Dry-run diff, per-record approved inverse/forward recovery and application-reader verification |

The local rehearsal measured build time, space and lock contention below. Repeat these checks on a current approved restore with production-compatible MariaDB settings before scheduling.

## Writer coexistence and deployment sequence

1. Pin release branch/commit and target MariaDB identity; obtain current source/grants/routine definition and enumerate all DB writer accounts, jobs, mobile consumers and read-like stock-recompute routes. Verify current Next.js environment independently; historical release notes are not current evidence.
2. Restore an approved consistent backup to an isolated environment, sanitize business identifiers and compare all table DDL/indexes/cutoff/aggregate baselines. Test this proposed migration and inverse on that restore. No production reset or copied fixtures in a live schema.
3. Deploy read-only purchase history behind view/capability flag, with write flag false. Verify scoped list/detail/print lookups and old history warnings; read-only routes must not call legacy write-on-read endpoints. Shipping read-only separately is optional and needs its own release authorization.
4. Rehearse ownership handoff for a chosen company: stop/fence PHP POS/purchase/returns/items/import/opname/mobile stock writers, including open tabs and independent DB paths. DB grants are database-wide on the known cPanel model; a per-company fence must be effective in every legacy entry point or use a coordinated whole-context maintenance window. A new client mutex alone is not a fence.
5. Under the freeze, establish five-source/cache/products reconciliation baseline and outstanding SO/returns/payments. Resolve only specifically approved anomalies or exclude affected products/documents. Record counts/sums/checksums and accepted unresolved exceptions privately. Do not transfer untrusted stock into a second balance.
6. Apply approved additive changes outside traffic; validate metadata/grants/indexes. Deploy gated writer using existing pinned-target/deployment guard, explicit module flag, acknowledged production write policy and dedicated account. Keep shared pool budget within existing MAX_CONNECTION_BUDGET; do not infer capacity from global max_connections=1000.
7. Enable only the agreed company/context after backend integration/concurrency/security/UAT pass; smoke-test with specifically authorized canary operations. Ordinary production purchasing requires operational authorization beyond this audit. Verify via modern and legacy readers, reports and product projection; no real payment/provider/hardware acceptance is implied by synthetic tests.
8. Monitor committed command/result/event counts, source/cache deltas, duplicate conflicts, timeouts, SQL errors, pool usage, SO lock conflicts and supplier payable projections. Stop on any unexplained quantity/value mismatch, duplicate financial effect, cross-company leak, permission bypass or missing mandatory event. Numeric latency/timeout stop thresholds come from approved staging baseline.

## Reconciliation plan

On an isolated consistent snapshot, generate private record ID sets for A-01–A-08. For each affected document/product, collect header/lines/payments/returns/opening entries and original document/backup evidence; record overlap to avoid double correction. Compute the **exact deployed** five-source formula with the 2025 cutoff and active opening entries. Compare db_items.stock and unique products mappings, distinguishing expected opening resets, stock-opname adjustments, missing records and genuine missing/duplicate contributions. Also compare posted gross/net amounts, returned quantities, last cost chronology and supplier balance projections.

Produce dry-run rows: record keys, evidence version, old value, proposed value, reason, source recovery proof, stock/payable delta, affected readers and rollback action. Never infer orphan product mapping by name similarity alone. Owner/finance reviews business exceptions; operations approves exact production candidates/window separately. Apply only approved guarded statements under the same fence and preserve immutable repair events. Re-read through application repositories and legacy report readers after each bounded batch; stop on changed preconditions. No bulk overwrite of stock, no force-paid status, no inferred financial correction.

## Rollback and forward recovery

Before any committed purchases: disable module flag, revoke its writer activation, rollback application artifact and optionally remove empty newly created schema artifacts after proving zero events/commands. If index-only rollback is needed before use, the reviewed inverse is:

```sql
ALTER TABLE db_purchase DROP INDEX uq_purchase_company_code,
  DROP INDEX idx_purchase_company_date, DROP INDEX idx_purchase_supplier_status;
ALTER TABLE db_purchaseitems DROP INDEX idx_purchase_items_doc;
ALTER TABLE db_purchasepayments DROP INDEX idx_purchase_payments_doc;
ALTER TABLE db_purchasereturn DROP INDEX idx_purchase_returns_doc;
ALTER TABLE db_purchaseitemsreturn DROP INDEX idx_purchase_return_item;
```

This SQL is conditional on recorded ownership of those exact new indexes and a safe lock window. Do not execute if an equivalent index pre-existed or another change depends on it. Empty metadata-table removal may use DROP TABLE in dependency order command→event→document only in an authorized rehearsal/rollback after explicit zero-row proof; no DROP is scheduled by this audit.

After committed purchases: disable new writes, drain in-flight commands and preserve all source records/events/keys/metadata. Return read-only service if possible. **Do not restore the pre-release stock snapshot over subsequent legitimate sales.** Correct a specific accepted receipt only by approved versioned compensation, checking current stock, subsequent returns/payments, master-price chronology and supplier effects. Application rollback retains additive tables and backward-readable commercial sources. Before re-enabling PHP, reconcile all committed new sources against the exact old recompute and prevent replay/double-posting; keep fence until that is proven. If source corruption is wider, use PITR/backup on isolated copy to derive a reviewed forward repair, not blind full production restoration.

Backup acceptance includes restoration and reader/report aggregate comparisons, not only existence of a dump. Record target/version, backup watermark, restore duration, availability impact, operator and recovery objective approved by operations; RPO/RTO cannot be honestly supplied from source alone.

## Local implementation rehearsal on 2026-12-09 WIB

The synthetic command fixture used the audited table definitions and MariaDB 11.4.13 in a dedicated loopback-only container. A separate container without networking mounted a copy of the stopped `kkisi-staging-data` volume. The source volume was mounted read-only for the copy. `kkisi-staging` remained stopped. The offline copy supplied the local `db_paymenttypes` definition and index measurements. Fifteen purchase, supplier, product and stock tables were logically restored from that copy to an independent local reconciliation schema. The restore watermark was `kkisi_local_staging_volume_copy_20261209`. It identifies the local copy date. The business data reflects its source staging snapshot.

| Check | Local evidence |
|---|---|
| Metadata DDL and grants | The fixture created exactly three InnoDB metadata tables. The database rejected malformed event and result JSON, duplicate document revisions, and duplicate command keys within a company. Different companies accepted the same key. The SELECT-only account could read after rollback and was denied a stock write. The writer was denied password reads, SO lock mutation, header deletes, DDL, and event/command updates or deletes. |
| Empty inverse and retained command data | All metadata tables were empty before their inverse in a separate fixture. The inverse and recreate succeeded. A subsequent simulated rollback to the legacy reader returned the stored commercial header while its committed command, event and document revision were retained. |
| Index preflight and inverse | The offline clone had zero blank codes and zero duplicate company/code groups. It already had the effective company/date key. Six new keys built with `ALGORITHM=INPLACE, LOCK=NONE` in 0.797 s including the local client. The inverse dropped those six and returned the inventory to its original definitions. |
| Index size and plans | InnoDB reported a total index-length increase of 2,179,072 bytes across the five tables. The sampled purchase-family files collectively grew by 65,536 apparent bytes. The supplier/status lookup selected the new covering key. The sampled line lookup kept using the existing `(purchase_id)` key. |
| Index write cost and locks | Three rolled-back 10,000-line inserts took 417.3, 110.3 and 93.3 ms with the new keys, then 83.6, 42.9 and 44.8 ms after inverse. This small ordered sample includes cache and local workload effects. A held read transaction made an online DDL lock probe hit its one-second lock timeout with error 1205. The probe left no index. |
| Historical reconciliation | All eight audited anomaly predicates had synthetic fixtures. The five-source fixture retained pre-cutoff active opening stock, excluded pre-cutoff documents, and used only the deployed parent status predicates. The independently restored staging tables produced 3,462 candidate findings across 807 overlapping record keys in 39.9 s wall time during concurrent local work. There were 5,543 headers without modern metadata and 403 stock/projection findings, including eight with multiple legacy items for the same projection. Checksums matched across all 15 tables before and after the run. Counts describe the local restore. |
| Legacy writer overlap | In a separately seeded SQL schedule, a PHP-style five-source calculation returned 100. A Final sale committed with a 5-unit decrease and cache 95. Applying the previously computed absolute value restored the cache to 100 while the five-source calculation returned 95. This exercised the SQL ordering of the deployed legacy and modern stock mutations. The actual PHP entry point and production writer fence require separate acceptance. |

The database artifacts, grant template and fixture instructions are in [the purchase database rehearsal runbook](../../../../apps/web/db/purchase/README.md). Parallel modern numbering belongs to the command integration suite. Keep the index bundle, historical repairs and production activation gated by the reviewed rollout sequence above.
