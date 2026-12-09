# Implementation checkpoints

The implementation lives on `feat/pos-purchase-management` from `8c7fc4cf` in a separate worktree. The audit baseline remains in the parent checkout. The opening inventory counted 14 specification documents, 12 evidence files, 42 requirements, 15 tasks and eight workstreams. The feature worktree contains a copy of that package for implementation review.

| Task | State | Implementation and verification |
|---|---|---|
| TASK-001 | Partial | Writer evidence in RELEASE_READINESS.md. The incompatible stale recompute was reproduced with separate SQL sessions. External writer boundaries and the production procedure definition remain open. |
| TASK-002 | Implemented, verification in progress | Purchase capability/navigation plus API, page, permission and CSRF gates. Mutation guards covered by purchase-command-http.test.mjs. Claude restored the five regressed route-guard and console scans and added the `PURCHASE_MODULE_ENABLED` release flag (default off). Live role inventory remains required before release. |
| TASK-003 | Verified for implemented domain policy | packages/domain/src/purchase. Exact sen, quantity, conversion, transitions and staging calculation fixtures pass. Material financial approvals remain open. |
| TASK-004 | Implemented, verification in progress | Prisma purchase reads, supplier/product lookups, query validation, bounded paginated history and company scope. |
| TASK-005 | Verified for isolated staging | Purchase command outcomes, revisions and events persist atomically in schema-equivalent fixtures. Concurrent duplicate, conflicting key, stale revision, recovery and grants exercised. |
| TASK-006 | Verified for implemented isolated subset | Pending, Ordered, Receive and same-item POS concurrency exercised with an independent five-source SQL oracle. Claude fixed receipts being refused into legacy negative stock and added T-PRICE/T-SCOPE database cases. Candidate cost/tax/expiry and mobile projection updates remain staging-only. |
| TASK-007 | Partial | Revision-based quantity correction and linked full uncompensated cancellation for eligible documents exercised in DB fixture. Claude added the case where a later POS sale consumed the stock: cancellation is refused with no change. Amendments involving a removed product, already paid/returned documents or historic adoption are gated. |
| TASK-008 | Partial | Positive regular supplier payments and simple unpaid supplier returns are implemented and exercised. Payment reversals, return correction/settlement and consignment writes depend on approved accounting rules. |
| TASK-009 | Implemented | Read warnings and read-only reconciliation identify historical categories, validate source/cache and produce private dry-run candidates. No automatic mutation. |
| TASK-010 | Verified in isolated browser for implemented actions | Existing console shell, history/detail/related data, new and revision screens, staged command recovery. Claude moved the detail-action browser script into the repository with five-source checks and restyled the correction screen. Scanner, printer, 200% zoom and release UAT remain. |
| TASK-011 | Partial | Scoped reporting and historical payment/return views. Print variant and export parity tracked separately. |
| TASK-012 | Partial | Bounded projections, measured index rehearsal, command instrumentation. Production-volume API and lock/concurrency performance targets remain open. |
| TASK-013 | Verified on isolated schema and local staged copy | Additive metadata, least-privilege grants, indexes and inverse rehearsal. Runtime grants and locks must be revalidated for an authorized future production release. |
| TASK-014 | Gated | Production activation is outside this directive. The deployed writer is not enabled by configuration; ownership and financial gates remain open. |
| TASK-015 | Verified for the implemented subset | Full lint, typecheck, test and build pass after the handover repairs. All seven DB-backed tests and both browser suites pass on the isolated fixture. Policy-gated families remain open. |

The baseline lint exited successfully with eight warnings, typecheck and production build passed, and recursive tests exited successfully. Baseline web suite reported 601 passed and 255 skipped. Domain and mobile reported 436 and 57 passed. Application reported 250 passed and zero failed, with additional suite-level entries accounting for the difference between tests and pass. The new isolated MariaDB command test uses actual writer grants and reopened connections. Fault injection terminated each of header, detail, stock, master, payment, audit, revision and idempotency stages, with unchanged source, command metadata and balances after rollback.

Environment recovery included launching Docker Desktop and provisioning separate fixture and offline rehearsal databases. The original stopped `kkisi_staging` volume was preserved. Fixture setup corrects the product type to the verified `Produk Jadi` value. Prisma exposes unsigned raw revision columns as bigint, so the adapter explicitly normalizes versions. Column-limited grants exposed and removed an unnecessary warehouse UPDATE.


## Claude checkpoint C1 — 9 December 2026

Codex stopped with five failing web tests in its final full run. The causes, fixes and remaining findings are in [HANDOVER_REPORT.md](HANDOVER_REPORT.md).

| Command (feature worktree) | Exit | Result |
|---|---|---|
| `pnpm lint` | 0 | 0 errors, 6 warnings, all in files outside Pembelian |
| `pnpm typecheck` | 0 | All four packages |
| `pnpm test` | 0 | Domain 448, application 250, mobile 57, web 619 passed. 0 failed. 261 web tests skipped because they need a database or browser environment; the purchase ones ran separately below. |
| `pnpm build` | 0 | All 10 purchase API routes and 8 pages built. The only warning (`process.exit` in `instrumentation.ts`) is also in the pre-feature baseline. |
| `PURCHASE_DB_TESTS=1 node --env-file=<fixture> --test tests/purchase-db.test.mjs tests/purchase-migration.test.mjs` | 0 | 5 passed, 0 skipped |
| `node --env-file=<reconcile> --test tests/purchase-reconciliation.test.mjs` | 0 | 2 passed |
| `PURCHASE_BROWSER_MUTATE=1 node tests/purchase-browser.mjs` | 0 | List, scope, detail, report, PDF variants, empty state, form-created Ordered document |
| `PURCHASE_BROWSER_MUTATE=1 node tests/purchase-actions-browser.mjs` | 0 | Return with lost response, payment, same-key cancellation, stale version, correction delta, POS stock visibility |

Next eligible work needs owner or finance input: D-01 writer fence, D-03 tax/discount/rounding, D-04 paid/returned reversal, D-05 consignment, D-06 backdating, D-07 export. Code-only work that remains: cross-adapter concurrency against sales return and stock opname, and print review against the legacy document fields.

## Phase 3 checkpoint P3-C1 — 9 December 2026 (paused by owner)

Baseline commit `d7acc23c` holds the Codex + Claude handover work. This checkpoint adds, all verified on the isolated fixture only:

| Area | Done | Evidence |
|---|---|---|
| D-01 writer fence | `db/purchase/004_writer_fence.sql` (+ rollback): per-company `purchase`/`stock` ownership, triggers on all purchase tables and stock sources, shared-lock drain, operator-only transitions through `frozen`. App checks ownership inside the command transaction (`WRITER_FENCED`, HTTP 423). Production write mode `PURCHASE_WRITES_ENABLED=1` added, off by default. | `tests/purchase-fence.test.mjs` 4/4 with real legacy, writer, POS and operator accounts; `purchase-command-config.test.mjs` 2/2 |
| D-03 money | `PURCHASE_BASELINE_POLICY_V1`, `allocatePurchaseTotal`, `purchaseReturnValueSen`; `PURCHASE_FINANCIAL_POLICY=baseline-v1` enables tax/discount/charges/rounding. Form gained line discount, document discount, other charges and a breakdown. | `packages/domain/tests/purchase-financial.test.mjs` 6/6 hand-computed |
| D-04 / H-05 | Paid and partly returned purchases can be returned or cancelled; paid purchases can be corrected. A return nets the payable once (return row settled, no refund receivable); overpayment is supplier credit. | `tests/purchase-financial-db.test.mjs` 4/4 |
| D-06 | Older receipt posts stock but skips master price (newer receipt wins); backdated movements into a period counted by an approved opname return `CLOSED_PERIOD`. | `purchase-db.test.mjs` test 4 updated, financial DB test 3 |

Last run: lint 0 errors; typecheck clean; purchase unit tests 30 pass, 14 env-skipped; domain purchase 18 pass; all purchase DB suites with `--test-concurrency=1`: 12 pass, 1 skip (item 5 needs re-negating).

**Resume here.** Remaining Phase 3 work, in order:
1. Browser rerun with `PURCHASE_FINANCIAL_POLICY=baseline-v1` (form discount fields, return/cancel consequence text), plus 200% zoom.
2. WS-12 cross-module concurrency: purchase vs sales return, stock opname finalize, product stock adjustment adapters.
3. WS-14 performance on `kkisi_purchase_reconcile_staging_copy` (production volume, snapshot about 1 month old).
4. D-07 export (CSV with formula-injection guard), D-05 consignment audit (still refused), WS-11 parity matrix.
5. H-05 historical anomaly report from the staging copy, skipped-test audit, the Phase 3 documents and runbooks, full gates, commits.

Fixture notes: `004_writer_fence.sql` and `fixture_writer_fence.sql` are applied to `kkisi_purchase_staging`; accounts `legacy_fixture` and `fence_operator` exist; their DSNs are in the private env file outside the repository. Synthetic tax id 2 (11%) and opname `SO-FIXTURE-CLOSED` (item 1, through 2026-12-05) were added.

## Phase 3 checkpoint P3-C2 — 10 December 2026 (Phase 3 complete)

Resumed from P3-C1. Every item on the P3-C1 resume list is done:

| Item | Result |
|---|---|
| Browser rerun with `baseline-v1` and 200% zoom | Both suites pass (`browser-4.log`, `browser-actions-4.log`) |
| WS-12 cross-module | 6 race tests with real adapters; [CROSS_MODULE_INTEGRATION_REPORT.md](CROSS_MODULE_INTEGRATION_REPORT.md) |
| WS-14 performance | S0/S1/S2/S2c at 128 MB and 1 GB on the production-volume clone; [PERFORMANCE_BENCHMARK.md](PERFORMANCE_BENCHMARK.md) |
| D-07 export | `.xlsx` (not CSV, to reuse the existing writer and keep exact numbers) with formula guard and 5,000-row cap |
| D-05 consignment | Own fence domain, stays legacy; Next.js refuses it |
| WS-11 parity | [LEGACY_PARITY_MATRIX.md](LEGACY_PARITY_MATRIX.md) |
| H-05 | Read-only query `db/purchase/reports/h05_supplier_return_double_netting.sql`; [HISTORICAL_ANOMALY_REPORT.md](HISTORICAL_ANOMALY_REPORT.md) |
| WS-13 | 002, 004, 005 rehearsed (forward, repeat, partial failure, rollback); 002 made repeatable |
| Skipped-test audit | 276 skips: 21 Pembelian (all run separately, all pass), 255 other modules (unchanged count) |
| Documents and runbooks | All Phase 3 documents in this folder |

Final gates: lint 0 errors; typecheck clean; `pnpm test` 0 failures (domain 454, application 250, mobile 57, web 625 pass / 276 skip); build passes; purchase DB 20/20 and reconciliation 2/2; both browser suites pass. See [TEST_EXECUTION_REPORT.md](TEST_EXECUTION_REPORT.md).

**Status: IMPLEMENTED — VERIFICATION INCOMPLETE.** See [RELEASE_READINESS_REPORT.md](RELEASE_READINESS_REPORT.md) for the gates and who needs to act.

Fixture state left behind (local only): `kkisi_purchase_staging` has the fence installed with company 1 domains back at `legacy`; `kkisi_purchase_perf` has 001, 002 and 005 applied and 004 rolled back. The local fixture dev server on :3578 was stopped for the build.
