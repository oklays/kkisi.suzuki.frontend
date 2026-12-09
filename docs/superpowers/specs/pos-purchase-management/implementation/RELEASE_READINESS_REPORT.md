# Release readiness report — end of Phase 3

**Date:** 10 December 2026
**Branch:** `feat/pos-purchase-management` (local only; not pushed, merged or deployed)

## Status: IMPLEMENTED — VERIFICATION INCOMPLETE

The Pembelian module is implemented and passes every local gate:

- lint, typecheck, `pnpm test` and build;
- 20/20 purchase database tests plus 2 reconciliation tests;
- both browser suites;
- migration rehearsal on a production-volume clone.

It is not ready for an authorized cutover, for three reasons:

1. The P0 writer-ownership gate is **not passed** on production. The fence exists and works locally. Its production prerequisites (privileges, definer, legacy account, writer inventory, fresh-snapshot rehearsal) are unverified.
2. Every financial rule (D-03, D-04, D-06) is an engineering default. Finance has not approved any of them, nor the H-05 historical treatment.
3. Consignment (REQ-015) is isolated, not implemented. Print parity and hardware are untested.

**"PRODUCTION RELEASE CANDIDATE — LIMITED SCOPE" was considered for a read-only release and not chosen.** Read-only history needs no fence. It still needs:

- the production role inventory (G4);
- the owner's view on the print gaps (G3);
- store UAT (G9).

Once those three are done, a read-only release (cutover stage 1) could be proposed as a limited-scope candidate.

## Gate register

| Gate | Phase 3 status | Evidence | What closes it |
|---|---|---|---|
| GATE-01 Inventory formula | Verified locally | Five-source oracle across purchase, POS, sales return, opname, adjustment | Fresh-snapshot check before stage 4 |
| GATE-02 Writer ownership (P0) | **Not passed** | [WRITER_OWNERSHIP_AND_FENCING.md](WRITER_OWNERSHIP_AND_FENCING.md) | Cutover G5, G6, G7 |
| GATE-03 Historical exceptions | Reported | [HISTORICAL_ANOMALY_REPORT.md](HISTORICAL_ANOMALY_REPORT.md): 112,404,530 double-netting exposure on the staging copy | Finance decision G2 |
| GATE-04 Financial rules | **Blocked on approval** | [BUSINESS_RULES_FINAL.md](BUSINESS_RULES_FINAL.md), [FINANCIAL_RECONCILIATION_REPORT.md](FINANCIAL_RECONCILIATION_REPORT.md) | Finance decision G1 |
| GATE-05 Transaction reliability | Verified locally | [CONCURRENCY_VERIFICATION_REPORT.md](CONCURRENCY_VERIFICATION_REPORT.md) | Real legacy PHP race, production lock limits |
| GATE-06 Database compatibility | Rehearsed on clone | [MIGRATION_REHEARSAL_REPORT.md](MIGRATION_REHEARSAL_REPORT.md) | Fresh production snapshot with production grants |
| GATE-07 Security | Verified locally | [SECURITY_VERIFICATION_REPORT.md](SECURITY_VERIFICATION_REPORT.md) | Production role inventory G4 |
| GATE-08 Functional acceptance | Partial | [UI_UX_ACCEPTANCE_REPORT.md](UI_UX_ACCEPTANCE_REPORT.md), [LEGACY_PARITY_MATRIX.md](LEGACY_PARITY_MATRIX.md) | Print decision, hardware, UAT |
| GATE-09 Performance | Measured at volume | [PERFORMANCE_BENCHMARK.md](PERFORMANCE_BENCHMARK.md) | DBA decision on 005 and the buffer pool; HTTP load test |
| GATE-10 Release and recovery | Runbooks written | [PRODUCTION_CUTOVER_RUNBOOK.md](PRODUCTION_CUTOVER_RUNBOOK.md), [ROLLBACK_RUNBOOK.md](ROLLBACK_RUNBOOK.md) | Go/no-go G1–G11 |

## Requirements (42)

| Status | Count |
|---|---:|
| Verified on the isolated fixture or clone | 21 |
| Implemented, approval pending | 9 |
| Partial | 9 |
| Blocked (REQ-015 consignment, MIG-002 fence in production, MIG-004 production release) | 3 |

Details per requirement are in [TRACEABILITY.md](TRACEABILITY.md).

## Safe-by-default state of this branch

If merged as is, nothing changes for users:

- `PURCHASE_MODULE_ENABLED` is off by default, and every purchase page and API answers 404.
- Writes need a separate flag, a production acknowledgement and a dedicated account, and each company's fence ownership defaults to legacy.
- No database script runs automatically.

## Top risks

| Risk | Severity | Mitigation in place | Remaining |
|---|---|---|---|
| Legacy stale recompute overwrites Next.js stock while the stock domain is legacy | High | Detected on the next Next.js write and refused | Moving the stock domain is a separate cutover (P3-04) |
| Historical return due double-counted in supplier figures | High (financial) | New writes net once | Finance decision |
| Non-covering index variant makes writes 5–15× slower | Medium | 005 is covering and review-only | DBA review |
| Unknown external writers to fenced tables | Medium | Fence refuses them once ownership moves | Writer inventory |
| Print layout differs from legacy | Low–medium | Recorded field by field | Owner decision |

## Who needs to act

| Who | Action |
|---|---|
| Finance | Approve or change D-03, D-04, D-06; decide H-05 treatment and the 977,500 of implied supplier credit |
| Owner | Print layout; pilot company; consignment scope; whether to propose the read-only release |
| DBA | Fence privileges and definer; writer inventory; 005 and the buffer pool; fresh-snapshot rehearsal |
| Store | UAT; scanner and printer tests |
