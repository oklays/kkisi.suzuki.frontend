# Business rules as implemented

These are the rules the Next.js purchase writer enforces at the end of Phase 3. "Implemented" means code and tests exist and pass on the isolated fixture. It does not mean finance or the owner approved the rule. Approval status for each rule is in [DECISION_REGISTER.md](DECISION_REGISTER.md).

## Stock (BR-001, BR-002)

1. Stock is a cache of five counted sources: approved stock entries (`db_stockentry.status = 1`) + Received purchase lines dated 2025 or later + sales returns − purchase returns − Final sales lines. This is the same formula legacy `Pos_model::update_items_quantity` uses.
2. A purchase posts stock only when its status is Received. Pending and Ordered documents never change stock or master prices.
3. Every write changes the cache by a delta inside the same transaction as its source row. The writer never recomputes absolutely.
4. Before a write, the writer checks that the item's cache equals its five sources. If not, it refuses with `HISTORICAL_RECONCILIATION_REQUIRED` and changes nothing.
5. A reversal never takes stock below zero. When a later sale already consumed the received units, cancellation is refused with no change.
6. Items locked by a stock opname count (`status_so = 1`) refuse purchase posting with `ITEM_LOCKED`.

## Money (BR-003, BR-006, REQ-011), D-03

Without `PURCHASE_FINANCIAL_POLICY=baseline-v1` the writer accepts only whole-Rupiah prices with no tax, discount or charges. Anything else returns `UNSUPPORTED_POLICY`.

With `baseline-v1` (`packages/domain/src/purchase/calculations.ts`):

| Step | Rule |
|---|---|
| Unit | All amounts are integer sen. Quantities are positive integers in base units after pack conversion. |
| Line gross | quantity × unit price |
| Line discount | Percent (half-up to the sen) or fixed. A fixed discount cannot exceed the gross. |
| Line tax | Exclusive: tax = net × rate, added to the line. Inclusive: tax = net × rate / (1 + rate), already inside the net. Half-up to the sen. |
| Header discount | Applied once, to the sum of line nets, excluding exclusive tax. The legacy defect that subtracted a raw percentage value is not reproduced (golden fixture G2). |
| Other charges | Added after the header discount. Optional tax on charges. |
| Rounding | The document total is rounded up to the next whole Rupiah. An exact Rupiah is never raised (G3). |
| Allocation | Header discount, charges, header tax and rounding are split over lines in proportion to line totals, using largest remainder. The parts always add up to the total. |
| Zero price | Refused |

Golden fixtures G1–G4 in `packages/domain/tests/purchase-financial.test.mjs` were computed by hand. The browser suite checks one form example (10% line discount, Rp200 document discount, Rp50 charges, giving Rp2.550) on screen and in the database.

## Immutable documents and reversals (REQ-006, REQ-007, REQ-008), D-04

1. A Received document is never deleted or rewritten in place. Legacy `delete_purchase` behaviour is not copied.
2. Corrections save a new version. Only the quantity delta moves stock.
3. Cancellation of a Received document writes linked purchase return rows for the remaining quantity. The original purchase rows stay as they were.
4. Paid and partly returned documents can be returned, cancelled and corrected.
5. A return's value is the line's allocated share for the returned units, with cumulative half-up rounding. Successive partial returns add up exactly to the line share, so a full return nets the document to zero.
6. If payments exceed the netted total, the difference is shown as supplier credit ("Selisih RpX menjadi kredit pemasok"), and further payments are refused.
7. Every command is idempotent per company, key, payload hash and actor. A replay returns the first outcome. The same key with a different payload is a conflict.

## Supplier returns: one effect only (H-05)

Legacy returns lower `db_purchase.grand_total` and also raise `db_suppliers.purchase_return_due`. The Next.js writer applies only the first effect. It records the return with `paid_amount = grand_total` (settled), so it adds no refund receivable. The supplier payable is therefore Σ(purchase grand_total − paid) and nothing else. The historical rows that carry both effects are measured in [HISTORICAL_ANOMALY_REPORT.md](HISTORICAL_ANOMALY_REPORT.md) and are not changed.

## Backdating (BR-007, BR-008), D-06

1. Purchase dates before 2025 and future dates are refused.
2. A receipt dated earlier than the latest Received purchase of the same item posts its stock but does not change master prices. The newer receipt keeps the price.
3. A movement dated inside a period already counted by an approved stock opname for that item is refused with `CLOSED_PERIOD`.
4. Selling-price changes need the `items_edit` permission in addition to purchase permissions.

## Consignment (REQ-015), D-05

Next.js does not write consignment (`jenis_pembelian = 'Konsinyasi'`). The repository refuses it with `UNSUPPORTED_POLICY` before any other check, and the database fence refuses it independently (`NX_WRITER_FENCED consignment`) while legacy owns the consignment domain. Consignment documents remain readable, filterable and exportable.

## Export (SEC-005, REQ-013), D-07

1. The report export is a server-generated `.xlsx` from one `REPEATABLE READ` snapshot, so the file matches one moment in time.
2. The export is capped at 5,000 rows. Above that it answers 422 `EXPORT_TOO_LARGE`; the screen shows the limit and asks for a narrower filter.
3. Every text cell that starts with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe, so spreadsheet programs do not run it as a formula.
4. Money columns are present only for users with `purchase_view`. Without it the export has no money columns.
5. Amounts are exact decimals. Supplier credit is shown as a negative due.
