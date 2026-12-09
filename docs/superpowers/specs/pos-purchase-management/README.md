# Pembelian — brownfield audit and implementation specification

Audit date **9 December 2026, WIB**. The historical audit below covered discovery, specification and planning. The later implementation directive is tracked in [implementation checkpoints](implementation/PROGRESS.md), [traceability](implementation/TRACEABILITY.md) and [release readiness](implementation/RELEASE_READINESS.md).

**Phase 3 (10 December 2026): IMPLEMENTED — VERIFICATION INCOMPLETE.** The module is implemented and verified on local fixtures and a production-volume clone. The production writer-ownership gate, finance approvals, consignment, print parity and hardware remain open. Start with [RELEASE_READINESS_REPORT.md](implementation/RELEASE_READINESS_REPORT.md).

| Phase 3 document | Contents |
|---|---|
| [PHASE-3-PLAN.md](implementation/PHASE-3-PLAN.md) | Workstreams, environments, commits |
| [BUSINESS_RULES_FINAL.md](implementation/BUSINESS_RULES_FINAL.md) | Rules the writer enforces |
| [DECISION_REGISTER.md](implementation/DECISION_REGISTER.md) | D-01…D-08, H-05, P3 decisions and approvers |
| [WRITER_OWNERSHIP_AND_FENCING.md](implementation/WRITER_OWNERSHIP_AND_FENCING.md) | D-01 fence design, evidence, production prerequisites |
| [LEGACY_PARITY_MATRIX.md](implementation/LEGACY_PARITY_MATRIX.md) | Legacy vs Next.js, feature by feature |
| [FINANCIAL_RECONCILIATION_REPORT.md](implementation/FINANCIAL_RECONCILIATION_REPORT.md) | Golden fixtures and raw-row reconciliation |
| [HISTORICAL_ANOMALY_REPORT.md](implementation/HISTORICAL_ANOMALY_REPORT.md) | H-05 supplier-return double netting (aggregates) |
| [CROSS_MODULE_INTEGRATION_REPORT.md](implementation/CROSS_MODULE_INTEGRATION_REPORT.md) | Shared effects with POS, returns, opname, products |
| [CONCURRENCY_VERIFICATION_REPORT.md](implementation/CONCURRENCY_VERIFICATION_REPORT.md) | Locking design and race results |
| [MIGRATION_REHEARSAL_REPORT.md](implementation/MIGRATION_REHEARSAL_REPORT.md) | 002/004/005 forward, repeat, partial failure, rollback |
| [PERFORMANCE_BENCHMARK.md](implementation/PERFORMANCE_BENCHMARK.md) | Fixture and production-volume measurements |
| [SECURITY_VERIFICATION_REPORT.md](implementation/SECURITY_VERIFICATION_REPORT.md) | Flags, request controls, database privileges |
| [UI_UX_ACCEPTANCE_REPORT.md](implementation/UI_UX_ACCEPTANCE_REPORT.md) | Layout, print audit, hardware gate |
| [TEST_EXECUTION_REPORT.md](implementation/TEST_EXECUTION_REPORT.md) | Gate results and skipped-test audit |
| [PRODUCTION_CUTOVER_RUNBOOK.md](implementation/PRODUCTION_CUTOVER_RUNBOOK.md) | Staged cutover with go/no-go criteria |
| [ROLLBACK_RUNBOOK.md](implementation/ROLLBACK_RUNBOOK.md) | Rollback by stage |
| [RELEASE_READINESS_REPORT.md](implementation/RELEASE_READINESS_REPORT.md) | Status, gates, risks, owners |

**Overall readiness: NOT READY — CRITICAL UNRESOLVED RISKS.** The module is feasible within the existing monorepo. Read-only history and pure calculation work can be planned independently; enabling purchase writes requires resolving inventory writer ownership, historical data exceptions and the financial decisions below. This status concerns implementation of the full operational module, not the usefulness or availability of this audit.

## Executive assessment

The deployed CodeIgniter Purchase module persists the header and lines through separate requests before final save. `Received` headers enter the stock formula; there is no separate receiving ledger or per-warehouse balance. Final save also updates product purchase price, selling price, packaging, tax and expiry, and may insert a supplier payment. Reusing only the form or incrementing a new stock table would miss these effects.

Production read-only checks found 5,882 purchase headers, including 5,868 Received and 14 Ordered. There are **99 orphan purchase lines, 1,276 lines referencing missing products, 22 Received headers without lines, 298 header/line status mismatches, and 49 purchase/product groups whose return quantity exceeds purchased quantity**. These populations overlap and must not be summed. There were no duplicate company/document codes or purchase/product groups in the checked snapshot. Findings do not establish the historical cause or financial loss.

Recommended design: reuse `packages/domain`, `packages/application`, app-owned Prisma adapters, existing session/CSRF/RBAC, and the console navigation registry. Keep commercial purchase records in existing tables, add command/revision audit metadata, and atomically maintain the existing stock cache and its counted purchase records. Do not activate simultaneous unfenced PHP recomputes and Next.js stock writers. Retain Pending/Ordered/Received, credit/payment/return/consignment behavior with explicit corrections; do not invent mandatory approval, partial receiving or FIFO.

## Deliverables

| Document | Contents |
|---|---|
| [current-state.md](current-state.md) | Repository, architecture, environments, reusable code, evidence limits |
| [legacy-audit.md](legacy-audit.md) | Complete functional inventory, actual lifecycle, sequence and write map |
| [database.md](database.md) | Verified entities, ERD, constraints, stock source and writer inventory |
| [findings.md](findings.md) | Source defects, measured data anomalies, reproduction and remediation |
| [performance.md](performance.md) | Query plans, query budgets, proposed indexes and benchmark protocol |
| [impact-analysis.md](impact-analysis.md) | Cross-module, security, database and deployment impact |
| [requirements.md](requirements.md) | EARS requirements and business, validation, security and migration rules |
| [design.md](design.md) | Proposed architecture, transaction protocol, contracts and authorization |
| [ui-ux.md](ui-ux.md) | Menu and structured specifications for all proposed screens |
| [migration-release.md](migration-release.md) | Review-only DDL, coexistence, reconciliation, release and rollback |
| [tasks.md](tasks.md) | WS-01–WS-08, dependencies, atomic tasks and verification checkpoints |
| [verification.md](verification.md) | Requirement/evidence/task/test/acceptance traceability and test matrix |
| [decisions.md](decisions.md) | Business alternatives, risks and readiness per dimension |
| [evidence/](evidence/) | Sanitized deployed hashes, DDL, endpoint inventory, queries, aggregate results and local checks |

The user's proposed 21-document outline is consolidated into these documents using the repository's existing `docs/superpowers/specs/<slug>/` convention. Executive summary and readiness are here; parity/business mapping in `legacy-audit.md`; rules in `requirements.md`; API/security in `design.md`; implementation/deployment in `tasks.md` and `migration-release.md`; acceptance/traceability in `verification.md`. No requested phase is silently omitted.

## Evidence and remaining acceptance

43 deployed/local source files were compared: **42 match; `Reports_model.php` differs** in QRIS inclusion in two profit summaries. Purchase controller/model, returns, inventory helper and purchase views match. The production database was inspected through its existing authorized SSH access with `START TRANSACTION READ ONLY`, a two-second per-statement ceiling and rollback. Schema and aggregate evidence contain no supplier identities or credentials.

Source-level behavior is distinguished from runtime acceptance throughout. Browser access host was unavailable; unauthenticated `/purchase` returned HTTP 200 with `Refresh: 0;url=.../logout`, explaining its empty body. No authenticated production purchase screen or mutation was exercised. Docker daemon was unavailable, so no new schema-equivalent MariaDB rehearsal or performance benchmark was claimed. Twenty existing related local tests passed; the deployed `final_total()` function and literal date predicate reproduced two calculation/filter defects locally.

The audit and specification baseline remains below. Full operational activation remains conditional on the explicit decisions and gates in [decisions.md](decisions.md).

Documentation verification passed: the brownfield skill coverage validator, all 42 requirement identifiers across design/tasks/verification, local Markdown links, deployed/local source hash evidence and local defect reproductions. The final Git verification for the audit showed this specification directory as its only repository addition. Implementation changes are tracked separately in the feature worktree.
