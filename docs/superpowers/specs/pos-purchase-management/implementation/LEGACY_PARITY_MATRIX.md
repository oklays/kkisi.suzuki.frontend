# Legacy parity matrix (WS-11)

Compares the deployed CodeIgniter purchase module (hash-checked source in the audit, see [../legacy-audit.md](../legacy-audit.md)) with the Next.js module at the end of Phase 3.

Parity values:

- **Same**: same observable behaviour.
- **Corrected**: a known legacy defect is deliberately not reproduced.
- **Different**: a deliberate change of behaviour.
- **Gap**: legacy has it and Next.js does not yet.
- **Not in scope**: neither side has it, or it was excluded on purpose.

"Verified" names the test that exercises the Next.js side. No authenticated legacy browser session was available, so legacy behaviour comes from source reading, not from running it.

## Lists, search and reports

| Feature | Legacy | Next.js | Parity | Verified by |
|---|---|---|---|---|
| Purchase list | DataTables, unbounded with `length=-1` | Paged, company-scoped | Corrected (bounded) | `purchase-history.test.mjs`, browser |
| Date filter | Year, month and day compared separately; ranges across months drop rows | Inclusive date range | Corrected | `purchase-history.test.mjs` |
| Search, sort | Many LIKE fields; count disagrees with list for consignment | Whitelisted sort; list, count and summary use the same predicate | Corrected | `purchase-history.test.mjs` |
| Summary totals | Separate queries with the same date defect | Same filtered scope as the list | Corrected | `purchase-history.test.mjs` |
| Consignment list | Separate menu and list | One list with a "Jenis" filter (Reguler / Konsinyasi) | Different | Browser |
| Purchase report | HTML table with SheetJS export in the browser | Report page and server-generated `.xlsx` | Different (see export) | `purchase-export.test.mjs`, browser |
| Payment and return history | Separate reports; joined payment rows can duplicate header totals | Detail pages with one row per payment and per return | Corrected | Browser |

## Export (D-07)

| Aspect | Legacy | Next.js | Parity |
|---|---|---|---|
| Generation | SheetJS converts the on-screen HTML table in the browser | Server writes `.xlsx` from one `REPEATABLE READ` snapshot | Different |
| Columns | #, Toko, invoice no, date, supplier ID, supplier name, payment type, total, paid, due | No, Toko, purchase number, supplier reference, date, supplier code, supplier name, kind, term, status, payment status, total, paid, due or supplier credit, data notes | Superset |
| Toko column | Store of each row; head office can list several stores | The signed-in company only; one store per file | Different: multi-store export is not available |
| Number format | Strings copied from formatted HTML | Exact numeric cells | Corrected |
| Formula injection | Not handled | Text starting with `=`, `+`, `-`, `@` or a control character is prefixed with `'` | Corrected |
| Size | Whatever the page loaded | Capped at 5,000 rows (422 above, with a message on screen) | Different |
| Price visibility | Same columns for every user who can open the report | Money columns only with `purchase_view` | Corrected |

## Documents and printing

| Feature | Legacy | Next.js | Parity |
|---|---|---|---|
| `purchase/pdf/{id}` link on the list | Broken: no such method | Not linked | Corrected |
| Invoice (FAKTUR) | `print_invoice` → `print-purchase-invoice_surjal.php` | PDF variant `invoice` | Gap in fields (below) |
| Goods receipt (RR) | `print_rr` → `print-purchase-invoice.php` | PDF variant `rr` | Gap in fields |
| Delivery note | Same view as invoice, prices visible | PDF variant `surat-jalan`, no prices | Different |
| Consignment invoice | `pdf_konsinyasi` | Uses the same three variants | Gap |
| Purchase return invoice | `print-purchase-return-invoice.php` | Not available | Gap |

Fields the legacy print has and the Next.js PDF lacks: store logo and address, selling price column (RR), returned quantity column, line discount %, paid and remaining amounts, tax invoice note, and the "Menyetujui" and "Admin" signature blocks. Details in [UI_UX_ACCEPTANCE_REPORT.md](UI_UX_ACCEPTANCE_REPORT.md).

## Writing

| Feature | Legacy | Next.js | Parity | Verified by |
|---|---|---|---|---|
| Create | Header saved first, lines saved per request, final save later | One atomic command with all lines | Corrected | `purchase-db.test.mjs`, browser |
| Document number | Prefix + Roman month/year + `MAX(id)+1`, resets AUTO_INCREMENT | Same display format, database identity, unique per company | Same format, corrected allocation | `purchase-db.test.mjs` |
| Supplier selection | Autocomplete plus inline new supplier | Autocomplete; no inline supplier creation | Gap (by design: supplier master stays in legacy) | `purchase-history.test.mjs` |
| Product lookup | Name, unit and pack barcode | Exact barcode or code first, then bounded text | Same plus code | `purchase-history.test.mjs` |
| Re-adding a product | Replace-row path loses quantity and double-counts the header | Identical lines merge; different attributes stay separate | Corrected | `purchase.test.mjs` |
| Discounts, tax, rounding | Inconsistent formulas; raw percentage subtracted | `baseline-v1`, only with the policy flag | Corrected, pending finance | Golden fixtures G1–G4, browser |
| Status Pending / Ordered / Received | Any status selectable at any time | Same statuses; only Received posts | Same | `purchase-db.test.mjs` |
| Stock posting | Absolute recompute per item, no locks | Delta in the same transaction, five-source check | Corrected | `purchase-db.test.mjs`, cross-module |
| Master prices on receipt | Overwrites cost and selling price | Only with `items_edit`, and only from the latest receipt | Corrected | `purchase-db.test.mjs` |
| Edit a Received document | Lines edited in place, cache catches up later | New version; quantity delta only | Corrected | `purchase-db.test.mjs`, browser |
| Delete | Destructive delete, faulty stock refresh | No delete; cancellation by linked return | Corrected | `purchase-financial-db.test.mjs`, browser |
| Supplier payment | Insert without `company_id`; no transaction | Atomic, idempotent, company-scoped | Corrected | `purchase-db.test.mjs`, browser |
| Payment deletion | Allowed | Not available | Gap (D-04: reversal rules not approved) | — |
| Purchase return | Separate module; lowers the total and also raises return due (H-05) | Linked return; one financial effect | Corrected | `purchase-financial-db.test.mjs` |
| Return of a paid purchase | Allowed | Allowed; overpayment becomes supplier credit | Same outcome, explicit credit | `purchase-financial-db.test.mjs`, browser |
| Consignment create, receive, return | Separate flow (`add_ajax_konsinyasi`, `verify_save_and_update_konsinyasi`) | Refused; stays in legacy under its own fence domain | Gap (D-05) | `purchase-fence.test.mjs` |
| Tax invoice flag (`faktur_pajak`) | Separate endpoint, changeable at any time | Set with the document and changed through a new version | Different | `purchase-db.test.mjs` |
| Approval stage | None | None | Same | — |
| Partial receiving | None | None | Same | — |
| Purchase import | None | None | Not in scope | — |
| FIFO or average cost | None | None | Not in scope | — |
