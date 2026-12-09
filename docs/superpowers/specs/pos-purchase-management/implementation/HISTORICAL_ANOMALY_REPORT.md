# Historical anomaly report: H-05 supplier-return double netting

**Report only.** No historical row was changed, and no correction is proposed here as an action. Deciding how to treat these amounts is for finance.

## Source

| Item | Value |
|---|---|
| Database | `kkisi_purchase_reconcile_staging_copy`, a local copy of the staging snapshot |
| Snapshot age | Purchases through 2026-09-29; about 10 weeks old on 10 December 2026. Later returns are not included. |
| Query | `apps/web/db/purchase/reports/h05_supplier_return_double_netting.sql`, read-only, aggregates only |
| Run | 10 December 2026, `START TRANSACTION READ ONLY`, 30 s statement cap, rolled back |
| Identifiers | None. No supplier, document or user identifier appears in this report. |

The same query can run against a fresh production snapshot when that is authorized. The figures below are not production figures.

## The mechanism

Legacy `Purchase_returns_model::verify_save_and_update` (about lines 370–376 and 655) does two things for each supplier return:

1. It lowers the original purchase's `grand_total` by the return amount and sets `return_bit = 1`. The purchase due (grand_total − paid) therefore already excludes the returned goods.
2. It raises `db_suppliers.purchase_return_due` by (return grand_total − return paid_amount), as if the supplier owed that amount back.

A reader that shows the payable as purchase due minus return due, or that treats return due as money the supplier owes, counts each unrefunded return twice.

## Measurements

### Linked returns by kind and year (amounts in Rupiah)

| Kind | Year | Returns | Headers netted | Return total | Refunds recorded | Exposure counted twice |
|---|---:|---:|---:|---:|---:|---:|
| Konsinyasi | 2023 | 85 | 85 | 9,328,630 | 0 | 9,328,630 |
| Konsinyasi | 2024 | 26 | 26 | 4,124,350 | 0 | 4,124,350 |
| Konsinyasi | 2025 | 163 | 163 | 27,165,800 | 0 | 27,165,800 |
| Konsinyasi | 2026 | 85 | 85 | 8,626,250 | 0 | 8,626,250 |
| **Konsinyasi** | | **359** | **359** | **49,245,030** | **0** | **49,245,030** |
| Reguler | 2023 | 78 | 77 | 7,512,040 | 0 | 7,512,040 |
| Reguler | 2024 | 31 | 31 | 3,840,968 | 0 | 3,840,968 |
| Reguler | 2025 | 137 | 137 | 28,301,792 | 0 | 28,301,792 |
| Reguler | 2026 | 119 | 119 | 23,504,700 | 0 | 23,504,700 |
| **Reguler** | | **365** | **364** | **63,159,500** | **0** | **63,159,500** |
| **All** | | **724** | **723** | **112,404,530** | **0** | **112,404,530** |

### Supplier cache

| Measure | Value |
|---|---:|
| Suppliers with a non-zero return due | 66 |
| Cached return due, total | 112,404,530 |
| Suppliers whose cached return due differs from its source rows | 0 |

The cache matches its source exactly. The issue is the meaning of the figure, not drift.

### Related anomalies

| Measure | Value |
|---|---:|
| Netted purchase headers with a negative stored total | 6 |
| Netted headers whose payments exceed the netted total | 9 |
| Supplier credit implied by those overpayments, not shown anywhere as credit | 977,500 |
| Returns whose original purchase is not flagged as netted (`return_bit`) | 1 |

## What this means

- No refund was ever recorded against a supplier return in this snapshot. Every return's full value sits in `purchase_return_due`, and every netted header already excludes it.
- Whether 112,404,530 was ever reported as owed by suppliers depends on which legacy reports and statements read `purchase_return_due`. That was not traced in Phase 3.
- The 6 negative totals and the 977,500 of overpayment are cases where the return exceeded what was still unpaid. In the Next.js writer these become explicit supplier credit; historically they are invisible.

## Effect on the Next.js module

- New Next.js returns apply only the netting effect and record the return as settled, so they add nothing to `purchase_return_due` (see [FINANCIAL_RECONCILIATION_REPORT.md](FINANCIAL_RECONCILIATION_REPORT.md)).
- Next.js reads show the stored netted totals as they are. The export labels negative dues as supplier credit.
- Negative totals carry the read warning `NEGATIVE_TOTAL`, and netted headers carry `LEGACY_RETURN_TOTAL` for users who can see prices. The overpaid headers and the unflagged header have no dedicated warning yet.

## Decisions needed (finance)

1. Is `purchase_return_due` used in any statement, report or settlement today? If so, which figure did suppliers actually settle?
2. Should the historical return due be cleared, kept for audit, or converted into supplier credit? Any of these is a production data correction and needs separate written authorization.
3. How should the 977,500 of implied supplier credit be treated?
