# Decision register

Status values:

- **Decided**: an owner, finance or the Phase 3 directive settled it.
- **Engineering default**: implemented because work had to proceed. It is reversible and needs the named approver before production use.
- **Open**: no choice made yet.

Nobody from finance or operations approved anything during Phase 3. Every financial rule below is an engineering default until they do.

| ID | Question | Status | Choice implemented | Approver needed | Reversibility |
|---|---|---|---|---|---|
| D-01 | How do legacy and Next.js avoid writing the same data? | Engineering default, verified locally | Per-company ownership per domain (purchase, consignment, stock) enforced by database triggers, with operator-only transitions through `frozen`. See [WRITER_OWNERSHIP_AND_FENCING.md](WRITER_OWNERSHIP_AND_FENCING.md). | Operations and DBA: trigger privilege, binlog setting, legacy account check | 004 rollback removes all enforcement objects |
| D-02 | Warehouse-level stock? | Decided (audit) | Company is the stock scope; warehouse stays 0 | — | — |
| D-03 | Tax, discount order, rounding | Engineering default | `baseline-v1`, off unless `PURCHASE_FINANCIAL_POLICY=baseline-v1`. See [BUSINESS_RULES_FINAL.md](BUSINESS_RULES_FINAL.md). | Finance | Flag off restores the narrow untaxed subset |
| D-04 | Correct or cancel paid and returned documents | Engineering default | Immutable source rows, linked compensating returns, version history, supplier credit for overpayment | Finance | New documents only; no historical rows changed |
| D-05 | Consignment | Decided by the Phase 3 directive ("implement or isolate") | Isolated: own fence domain that stays with legacy; Next.js refuses consignment commands. REQ-015 is not verified. | Finance for any future implementation | — |
| D-06 | Backdating and closed periods | Engineering default | No dates before 2025 or in the future; older receipts do not change master price; refused inside an approved opname period (`CLOSED_PERIOD`) | Owner and finance | Code-level |
| D-07 | Export format and protection | Engineering default within the directive | Server `.xlsx`, one snapshot, 5,000-row cap, formula guard, money columns only with `purchase_view` | Owner (format and columns) | Code-level |
| D-08 | `proc_stock_opname` and other external writers | Open | Not changed. The definition could not be read in the audit. | DBA | — |
| H-05 | Historical double-netted supplier returns | Decided by the directive: report, do not fix | New writes net once. 112,404,530 in historical return due is reported, not changed. | Finance: how to treat the historical amount | No change made |
| P3-01 | Index migration 005 | Engineering default: review only | Covering keys measured. Not applied anywhere except the clone. The non-covering variant made the 50-item check slower (2.5 s p50). | DBA | 005 rollback |
| P3-02 | Fence lock wait | Engineering default | `lock_wait_timeout = 3` s in 004, so a busy table fails the script instead of queueing POS traffic. The script is repeatable. | DBA | — |
| P3-03 | Production buffer pool | Open | Unknown. The 128 MB and 1 GB benchmarks give different write-path numbers. | DBA | — |
| P3-04 | Stock-domain cutover | Open | The stock domain stays legacy. A stale legacy recompute is detected and refused only after the stock domain moves to Next.js. | Owner and operations | Fence transition |
| P3-05 | Print field parity | Open | The Next.js PDF variants lack some legacy fields (see [UI_UX_ACCEPTANCE_REPORT.md](UI_UX_ACCEPTANCE_REPORT.md)). | Owner | Code-level |
