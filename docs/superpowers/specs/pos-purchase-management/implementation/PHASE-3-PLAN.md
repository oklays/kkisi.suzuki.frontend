# Phase 3 plan and execution record

Phase 3 started from the handover baseline `d7acc23c` on `feat/pos-purchase-management`. The aim was a verified readiness status, not a rebuild. All work ran on local, disposable databases. Nothing was pushed, merged or deployed, and no production database was read or written in this phase.

## Environments used

| Name | What it is | Used for |
|---|---|---|
| `kkisi_purchase_staging` | Synthetic schema-equivalent fixture in the local `kkisi-purchase-*` MariaDB 11.4 container | DB suites, browser suites, fence and cross-module races |
| `kkisi_purchase_reconcile_staging_copy` | Local copy of the staging snapshot (purchases through 2026-09-29, sales through 2026-11-07; about 33 days old on 10 December 2026) | H-05 aggregates, read-only reconciliation |
| `kkisi_purchase_perf` | Isolated clone of the staging copy | WS-13 migration rehearsal, WS-14 volume benchmark |

Production was not refreshed: no authorization for a production refresh exists in this directive. `kkisi_staging` was not touched.

## Workstreams and outcome

| Workstream | Scope | Outcome | Main evidence |
|---|---|---|---|
| WS-09 | Baseline commit | Done, `d7acc23c` | Git history |
| WS-10 D-01 | Writer ownership fence | Implemented and verified on fixture and clone. Production gate not passed. | [WRITER_OWNERSHIP_AND_FENCING.md](WRITER_OWNERSHIP_AND_FENCING.md) |
| WS-10 D-03 | Money policy with golden fixtures | `baseline-v1` implemented behind `PURCHASE_FINANCIAL_POLICY`; finance approval pending | [BUSINESS_RULES_FINAL.md](BUSINESS_RULES_FINAL.md), [FINANCIAL_RECONCILIATION_REPORT.md](FINANCIAL_RECONCILIATION_REPORT.md) |
| WS-10 D-04 | Immutable documents, compensating reversals | Implemented; paid and partly returned documents reverse through linked returns | Same |
| WS-10 D-05 | Consignment | Isolated behind its own fence domain; Next.js refuses consignment writes. REQ-015 not verified. | [DECISION_REGISTER.md](DECISION_REGISTER.md) |
| WS-10 D-06 | Backdating | Older receipts skip master price; movements into an approved-opname period are refused | [BUSINESS_RULES_FINAL.md](BUSINESS_RULES_FINAL.md) |
| WS-10 D-07 | Export and report parity | Server-side `.xlsx` with formula guard, one snapshot, 5,000-row cap | [LEGACY_PARITY_MATRIX.md](LEGACY_PARITY_MATRIX.md) |
| WS-10 H-05 | Supplier-return double netting | New writes net once; historical report only, no fixes | [HISTORICAL_ANOMALY_REPORT.md](HISTORICAL_ANOMALY_REPORT.md) |
| WS-11 | Parity matrix | Written | [LEGACY_PARITY_MATRIX.md](LEGACY_PARITY_MATRIX.md) |
| WS-12 | Cross-module integration and concurrency | 6 race tests with real adapters and an independent SQL oracle | [CROSS_MODULE_INTEGRATION_REPORT.md](CROSS_MODULE_INTEGRATION_REPORT.md), [CONCURRENCY_VERIFICATION_REPORT.md](CONCURRENCY_VERIFICATION_REPORT.md) |
| WS-13 | Migration rehearsal | Forward, repeat, partial failure and rollback for 002, 004 and 005 on the clone | [MIGRATION_REHEARSAL_REPORT.md](MIGRATION_REHEARSAL_REPORT.md) |
| WS-14 | Performance | Volume benchmark S0/S1/S2/S2c at two buffer-pool sizes, with EXPLAIN | [PERFORMANCE_BENCHMARK.md](PERFORMANCE_BENCHMARK.md) |
| WS-15 | UI/UX, print, hardware | 4 widths and 200% zoom pass; print gaps recorded; hardware not tested | [UI_UX_ACCEPTANCE_REPORT.md](UI_UX_ACCEPTANCE_REPORT.md) |
| WS-16 | QA and security | 42 requirements reconciled, 276 skips audited, flags verified | [TEST_EXECUTION_REPORT.md](TEST_EXECUTION_REPORT.md), [SECURITY_VERIFICATION_REPORT.md](SECURITY_VERIFICATION_REPORT.md) |
| WS-17 | Cutover and rollback | Runbooks with go/no-go criteria | [PRODUCTION_CUTOVER_RUNBOOK.md](PRODUCTION_CUTOVER_RUNBOOK.md), [ROLLBACK_RUNBOOK.md](ROLLBACK_RUNBOOK.md) |

Overall status and the remaining gates are in [RELEASE_READINESS_REPORT.md](RELEASE_READINESS_REPORT.md).

## Phase 3 commits

| Commit | Change |
|---|---|
| `d7acc23c` | Baseline: handover work |
| `585927d7` | Writer fence, baseline money policy, single-effect returns (P3-C1) |
| `b77af04f` | Browser coverage for D-03 discounts, D-04 paid returns, 200% zoom |
| `08bf9e8f` | WS-12 cross-module races with real writers and a five-source oracle |
| `ec044d24` | Repeatable 002 with rollback; bounded metadata-lock wait in 004 |
| `0b85ea53` | Volume benchmark and review-only covering stock-source indexes |
| `0491fa2c` | D-07 report `.xlsx` export with formula guard and one snapshot |
| `e6722e8d` | D-05 consignment domain stays with legacy during split ownership |
| later | H-05 report query and the Phase 3 documents |

Raw logs are kept in `.local/purchase-verification/phase3/`, which Git ignores. They contain fixture identifiers and are not committed.
