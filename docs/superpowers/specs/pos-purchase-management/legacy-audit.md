# Legacy functional inventory and process mapping

Evidence convention: **source** means inspected deployed code, confirmed against local hashes where applicable; **data** means aggregate read-only production evidence; **runtime** requires an exercised flow. EXISTING below establishes source capability and, where stated, persisted usage; it does not claim authenticated browser acceptance. NOT AVAILABLE means absent from the inspected Purchase flow, not proof that no external application provides it.

## Functional parity and gap matrix

| Feature | Classification and verified legacy behavior | Existing Next.js / gap | Proposed behavior / priority |
|---|---|---|---|
| Listing/history | EXISTING, `Purchase::ajax_list`, model DataTables, data has 5,882 headers | No Purchase route or repository | Scoped paginated list including historical rows; P1 |
| Date filter | BROKEN, separate year/month/day comparisons exclude valid cross-month ranges | Sales history already uses whole-date range | Inclusive dates using half-open range; P0 |
| Search/sort/count | PARTIAL, many LIKE fields, `length=-1` unbounded, filtered count materializes rows; list/count disagree on consignment | Sales query parsers reusable | Whitelist sort, cap pages, identical predicates/count/summary; P1/P2 |
| Summary | PARTIAL, invoice/value/paid/due separate queries, same date defect | No Purchase summary | Same filtered scope, truthful aggregates; P2 |
| Create header | EXISTING, list modal → `add_ajax` persists header then opens entry page | Missing | Complete header+lines command, no empty posting; P1 |
| Purchase code | PARTIAL, company prefix + Roman current month/year + `MAX(id)+1`, resets AUTO_INCREMENT | POS has locked numbering patterns | DB identity allocation + preserved display format; unique constraint; P0 |
| Supplier selection | EXISTING, company master, inline `save_supplier`/`newsupplier` | No live supplier purchasing adapter | Scoped autocomplete; inline creation only with supplier permission; P1 |
| Supplier reference/date/note | EXISTING, `reference_no`, `purchase_date`, `purchase_note` | Missing | Preserve fields and 50-character reference limit; P1 |
| Document dates | EXISTING purchase date and create timestamps, payment date and due date | Missing | Distinguish business date, due date, audit timestamp; P1 |
| Supplier tax invoice | EXISTING integer `faktur_pajak`, independent write endpoint | Missing | Preserve existing flag semantics, not invent an invoice-string field; P1 |
| Product lookup | EXISTING name/unit and pack barcode in active inline JS; PARTIAL SKU: active query does not search `sku`/`item_code` | POS has exact barcode/code semantics | Scoped bounded name/SKU/code/unit+pack barcode lookup; P1, SKU improvement P2 |
| Multi-item purchase | EXISTING, persisted `db_purchaseitems` while editing | Missing | Local editable items until explicit atomic save; P1 |
| Re-add product | BROKEN, `save_items` replace-row path preserves old qty, omits purchase_price, increments header again | Missing | Explicit identical-line merge; different attributes stay separate; P0 |
| Qty/pack | PARTIAL, pack default 1 multiplied by master unit_perpack; DB quantities int; zero pack data exists | Existing integer quantity policies | Positive integer base units and snapshotted pack conversion; P0 |
| Purchase price | EXISTING per-unit base price and purchase_price fields | Exact money helpers available | Compute/validate server-side; P0 |
| Discounts | BROKEN/PARTIAL, line discount and global percentage/fixed UI; inconsistent formulas | Money helpers only | Correct once-only line and header discounts with approved formula; P0 |
| Tax/charges | PARTIAL, inclusive/exclusive item purchase_price; header tax abuses other charges fields; mixed totals | Tax master/product adapters available | Explicit approved field mapping; no speculative VAT rule; P0 |
| Rounding | EXISTING active `final_total` uses `Math.ceil` to whole Rupiah, stores negative round_off | Existing sen formatting | Preserve whole-Rupiah ceiling after policy approval; show adjustment clearly; P0 |
| Cash/credit/due | EXISTING Cash/Kredit etc in header `payment_type`, due date `term_of_payment`; actual payment method separate | POS financial logic is customer-facing | Preserve distinction between purchase terms and payment method; P1 |
| Supplier payment | EXISTING entry payment, pay modal, payment history/delete; source permission mismatches | No supplier-payment engine | Atomic idempotent supplier payment with correct permissions; P0/P1 |
| Supplier payable | EXISTING `purchase_due`, `purchase_return_due`, derived supplier payment cache | Missing | Preserve payable semantics with supplier serialization; P0 |
| Status lifecycle | PARTIAL Pending/Ordered/Received selectable, no enforced graph; 14 Ordered and 5,868 Received | Missing | Nonposting Pending/Ordered and explicit Received event; P0 |
| Draft | PARTIAL: persisted nonreceived header/items, no independent Draft status | Missing | Preserve Pending/Ordered save; optional browser unsaved state, no mandatory approval; P1 |
| Approval | NOT AVAILABLE as separate purchase approval | Stock opname approval is a different process | Do not add approval stage; P3 only if requested |
| Partial goods receiving | NOT AVAILABLE: no ordered-vs-received quantity or receipt table in flow | Synthetic warehouse preview is unrelated | All lines Received together; partial receipt remains optional separate scope; P3 |
| Destination | PARTIAL schema has warehouse_id, active form/write omits it; no warehouses in data | Global warehouse master, branch inventory | Company is real stock scope; do not pretend warehouse allocation works; P0 decision |
| Stock posting | EXISTING on Received header, recomputed through Pos_model | Existing sales delta, returns delta and opname | Same counted purchase source + atomic stock delta; P0 |
| Cost/master pricing | EXISTING Received save overwrites price, purchase_price, sales_price, margin/tax/expiry/pack | Existing product editing permissions | Explicit authorized price update preview; no silent selling price change; P0 decision |
| Edit | PARTIAL even Received records editable; per-line edits persist before header save | Missing | Versioned atomic correction; block ambiguous historical/returned cases; P0/P1 |
| Delete/cancel | BROKEN destructive delete, stock recompute ordering/property defect; no dedicated cancellation state | Missing | Reviewed non-destructive reversal for posted purchase; P0 business change |
| Purchase return | EXISTING separate `Purchase_return` controller/model/views, reduces stock and purchase total; over-return populations exist | Only sales returns implemented | Retain supplier return separately from cancellation; enforce purchased-minus-returned bound; P0/P1 |
| Consignment | EXISTING separate list/add/update/invoice/return flows; shares tables, `jenis_pembelian=Konsinyasi` | Missing | Retain kind filter and distinct payable/return treatment; release gate until finance decision; P1 |
| Detail | EXISTING `invoice`, pur-invoice views, payment tables | SalesDetail layout pattern reusable | Purchase detail + posting/audit evidence; P1 |
| Print | BROKEN standard list links `purchase/pdf/{id}` but no pdf method/custom route; `print_invoice`, `print_rr`, `pdf_konsinyasi` exist | PDF-lib available | Explicit invoice and RR/surat-jalan document variants after field review; P1 |
| Import | NOT AVAILABLE for purchase transactions; Import supports master suppliers/items | Supplier/item import is not purchase import | No purchase import in parity scope; P3 |
| Export | UNVERIFIED dedicated Purchase export; report HTML/JS exists | Sales export engine cannot supply purchase data | Invoice printing P1; optional bounded CSV P2 pending actual report parity |
| Reporting | EXISTING purchase, return and payment reports; PARTIAL joined payment fan-out can duplicate header totals | No Purchase report | Retain report entry points with one row per purchase / aggregated payment; P1 |
| FIFO/weighted average | NOT AVAILABLE in inspected purchase path | No evidence of costing engine | Preserve last-price update and existing periodic HPP/report meanings; no FIFO rewrite |
| Audit trail | PARTIAL created_by/date/ip/name, mutable timestamp; no immutable purchase movement journal | Structured logs, stock posting proposal | Append transaction audit revisions; no invented historical before-stock; P0 |

## Actual lifecycle and all write boundaries

```mermaid
flowchart TD
 A[Purchase list with date filters] --> B[Modal supplier/date/status/terms]
 B --> C[add_ajax: ALTER counter and INSERT header]
 C --> D[Open purchase entry by id]
 D --> E[Search product read]
 E --> F[return_row_with_data: INSERT or replace detail and add header totals]
 F --> G[update_qty / delete item / update_po / tax flag: independent writes]
 G --> H[purchase_save_and_update transaction]
 H --> I[UPDATE purchase header from submitted totals]
 I --> J{Header Received?}
 J -->|yes| K[Mark details Received]
 K --> L[For each item recompute cache from five sources]
 L --> M[Update products current_stock if barcode mapping exists]
 M --> N[Update master pack expiry cost selling price tax and unlock SO]
 J -->|no| O[Skip stock and master update]
 N --> P[Optional INSERT payment]
 O --> P
 P --> Q[Recompute header payment status and supplier due]
 Q --> R[Delete and rebuild supplier payment cache]
 R --> S[Commit attempted; return success string]
```

```mermaid
sequenceDiagram
 participant U as Operator
 participant V as PHP view and AJAX
 participant C as Purchase controller/model
 participant DB as Shared MariaDB
 participant P as Pos_model
 U->>V: Create purchase / choose supplier
 V->>C: add_ajax
 C->>DB: ALTER AUTO_INCREMENT; SELECT MAX; INSERT db_purchase
 C-->>V: purchase_id
 U->>V: Select product and edit qty
 V->>C: return_row_with_data, update_qty
 C->>DB: Independent db_purchaseitems and db_purchase writes
 Note over C,DB: Earlier writes already committed; final-save transaction cannot roll them back
 U->>V: Save with Received
 V->>C: purchase_save_and_update
 C->>DB: BEGIN; header UPDATE; detail statuses UPDATE
 loop Every purchase line
 C->>P: update_items_quantity(item,company)
 P->>DB: SUM opening/purchases/sales/returns; UPDATE db_items.stock
 P->>DB: UPDATE products.current_stock where code/user_id
 C->>DB: UPDATE db_items prices/pack/expiry/tax/status_so
 end
 C->>DB: Payment INSERT if amount; payable/cache updates
 C->>DB: COMMIT without comprehensive trans_status result handling
 C-->>V: success marker
```

| Entry point / source | Writes and effects | Atomicity |
|---|---|---|
| `Purchase::add_ajax` ~267–350; consignment sibling ~352 | ALTER db_purchase counter; INSERT header | Separate request, no enclosing transaction |
| `Purchase_model::get_items_info/save_items` ~977–1079; consignment ~1083–1180 | INSERT detail, sometimes DELETE replaced detail, increment header subtotal/total | No transaction; GET-shaped route has side effects |
| `Purchase::update_qty` ~793–884 | Detail UPDATE twice; header totals; master item_name/unit_perpack | No transaction or stock recompute |
| `ajax_delete_item`, `update_po`, `update_tax_faktur` | DELETE line; independent header summary/tax flag updates | Separate requests; editing Received can alter source before cache catches up |
| `verify_save_and_update` ~374–547 | Header; detail statuses; stock cache; mobile products cache; master prices/tax/expiry/pack; payment; supplier dues/payment cache | BEGIN/COMMIT covers only this request; failure echo can continue; no comprehensive abort/status check |
| Consignment final save ~549–705 | Similar writes, own status branch and pricing treatment | Must preserve branch-specific behavior pending finance review |
| `save_payment` ~1681–1718 | INSERT payment; header paid/status; supplier due; supplier payment cache | No transaction; company_id omitted on separate payment insert |
| `delete_payment` ~771–789 | DELETE payment; same recomputations | Explicit transaction, ownership validation still deficient |
| `delete_purchase` ~877–935 | Attempts stock refresh before deletion; DELETE header/payment/lines; payable/cache refresh | Transaction present, invalid property and ordering; early returns bypass cleanup |
| `Purchase_returns_model::verify_save_and_update` ~170–383 | ALTER return counter; insert/update return header; delete+insert return lines; stock/products recompute; optional return payment; subtract return from original grand_total; supplier return due; payment cache effects | DDL can implicitly commit; early failures not uniformly rolled back |
| Return delete ~684–723 | Deletes return header/items/payments, rebuild return flags, refreshes stock and dues | Needs return-finance reconciliation; do not copy destruction |
| `record_supplier_payment` helper ~121–138 | DELETE derived supplier payment rows then INSERT grouped payment projection | Aggregation lacks company_id in inserted columns; recomputation is not immutable history |

Every public Purchase/Return method and its explicit permission is enumerated in `evidence/legacy-endpoints.md`, including auxiliary detail, search, payment, barcode and consignment endpoints. Controller login is not a replacement for action-level authorization.

## Verified financial behavior versus proposed corrections

`purchase.php::calculate_purchase_price` sets purchase_price to base price for Inclusive or base plus item tax for Exclusive. Its line total is quantity × base price minus discount, while header calculations use different fields and do not consistently include item tax. `final_total` subtracts the raw header discount input regardless of percentage mode, applies the selected header tax to the remainder and ceilings to Rupiah. `update_qty` subtracts line discounts again; `update_po` subsequently replaces totals from another sum. The backend trusts hidden totals. These are inconsistent implementations, not an approved tax/accounting policy.

The legacy supplier payable uses Received purchase grand_total minus paid_amount. Returns mutate grand_total downward and separately calculate return payable; this creates a double-netting risk if a new reader subtracts returns again. HPP reporting in deployed `Reports_model` uses previous approved stock-opname valuation + categorized Received purchase totals − current approved stock-opname valuation. Sales lines snapshot purchase cost elsewhere. Neither is proof of FIFO or moving weighted average. Reconcile these distinct meanings before changing financial fields.

There is no supported evidence of a receipt-per-line or warehouse stock table. An Ordered header later changed to Received posts all its persisted lines through the header-based recompute. A line carrying Received under a nonreceived header does not itself post. Conversely a newly inserted line under an already Received header becomes counted by a later recompute, even before the user finishes saving.
