# Financial reconciliation report

**Scope:** documents written by the Next.js purchase writer on the isolated fixture, with `PURCHASE_FINANCIAL_POLICY=baseline-v1`. Historical legacy documents are covered separately in [HISTORICAL_ANOMALY_REPORT.md](HISTORICAL_ANOMALY_REPORT.md).

**Not a finance sign-off.** The rules are engineering defaults (see [DECISION_REGISTER.md](DECISION_REGISTER.md)), and the reconciliation proves the code follows them exactly. Whether the rules are right is for finance to decide.

## Golden fixtures (pure calculation)

`packages/domain/tests/purchase-financial.test.mjs`, every value computed by hand:

| Fixture | What it proves | Result |
|---|---|---|
| G1 | Mixed exclusive and inclusive tax, percent and fixed line discounts, header discount, charges and the Rupiah ceiling together | Pass |
| G2 | The legacy defect that subtracts a raw percentage as Rupiah is not reproduced | Pass |
| G3 | An exact Rupiah total is never raised; one sen over rounds up a whole Rupiah | Pass |
| G4 | Large documents stay exact up to the money ceiling | Pass |
| Allocation | Header amounts split over lines always add up to the document total, deterministically | Pass |
| Partial returns | Successive partial returns add up exactly to the line's share | Pass |

## End-to-end scenario on the database

`purchase-financial-db.test.mjs`, test "H-05/D-04", with real writer grants:

| Step | Amount (sen) | Check |
|---|---:|---|
| Line a: 10 × 1,234.50, 10% discount, 11% exclusive tax | 1,233,266 | |
| Line b: 4 × 5,000.00, fixed 250.00 discount, 11% inclusive tax | 1,975,000 | |
| Header 5% discount on 3,086,050 | −154,303 | |
| Charges | +150,000 | |
| Unrounded total | 3,203,963 | |
| Total after the Rupiah ceiling | **3,204,000** | Header, supplier payable and both stock caches match |
| Payment | 1,000,000 | Status Partial |
| Return 3 of 10 units of line a | −369,488 | Return row settled (`paid_amount = grand_total`); supplier return due unchanged |
| Return 1 of 4 units of line b | −493,094 | Same |
| Cancel the rest (862,138 + 1,479,280) | −2,341,418 | Header total 0; stock back to the start |
| Result | Supplier credit 1,000,000 | Event snapshot: `supplierCreditSen = 1,000,000`, `refundReceivableSen = 0`; further payment refused |

The second test, "D-04", corrects a fully paid purchase to a lower cost. The difference becomes supplier credit and further payment is refused.

## Raw-row reconciliation of every Next.js document

Test "every Next.js purchase reconciles from raw rows" runs over all documents the writer created on the fixture. That includes documents from every other suite, so it covers creates, corrections, payments, returns and cancellations.

| Invariant | Result |
|---|---|
| `db_purchase.paid_amount` = sum of its `db_purchasepayments` rows | Holds for every document |
| `db_purchase.grand_total` = original total from the event history − sum of returns | Holds for every document with a history |
| Each return row's `grand_total` = the return value in its event | Holds |
| Each return written with a settlement has `paid_amount = grand_total` and no refund receivable | Holds |

## Supplier payable

The writer changes the supplier's `purchase_due` by the change in the document balance (grand_total − paid_amount), so a return lowers it once. It recomputes `purchase_return_due` from the return rows, and its own returns are settled rows that add zero. New documents therefore carry the return effect only once. The legacy figure `purchase_return_due` still contains historical returns; readers must not subtract it from a total that already nets those returns (H-05).

## Not reconciled

- Consignment documents. Next.js does not write them.
- Payment reversal and deletion. Not implemented; the rules are not approved.
- Any figure on production. No production reconciliation was run in Phase 3.
