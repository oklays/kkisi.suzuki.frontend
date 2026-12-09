# UI/UX screen specification

Scope: structured screen specifications, not implemented pages or a claim of rendered acceptance. Reuse `ConsoleFrame`, `PageBreadcrumbs`, the existing blue `#003399` primary accent and neutral sales/inventory surfaces, typography and lucide icon registry. Design read: frequent multi-item store receiving by authorized staff; correctness and keyboard flow dominate. ENERGY=2, RHYTHM=2, MOTION=1; dense operational tables, one primary action, restrained status colors, no decorative metrics or new animation library.

## Navigation

Add **Pembelian** to TOKO & POS after Produk & Inventory in the single `CONSOLE_NAVIGATION` registry, href `/purchase`, proposed icon key `purchase` resolved to lucide `ShoppingCart` or `PackagePlus` after checking existing icon mappings. Visibility requires `toko.purchase.view`; creation requires create/finalize permissions independently. Use the longest-prefix active rule; return/detail/edit remain children of Purchase. Breadcrumbs: TOKO & POS → Pembelian → document code → Ubah/Retur as applicable. A purchase-only manager must land in console rather than cashier-only POS. Branch switch clears stale lookup selections/form state after unsaved-change warning.

## List — `/purchase`

```text
TOKO & POS / Pembelian                         [Cabang aktif]
Pembelian                                      [+ Buat Pembelian]
Catat pembelian supplier dan periksa barang yang diterima.
Dokumen: n  |  Nilai diterima: Rp…  |  Belum dibayar: Rp…
[Nomor/ref/supplier] [Dari tanggal] [Sampai] [Status] [Filter lain] [Reset]
Nomor | Tanggal | Supplier | Jenis | Status | Produk/Qty | Nilai | Pembayaran | Aksi
…
Menampilkan 1–25 dari n                          [Sebelumnya] [Berikutnya]
```

Summary metrics use the same company/date/filter definition as list, with labels disclosing whether value is Received-only. Show unavailable amounts/partial coverage with a warning rather than Rp0. Total supplier/qty metrics are optional only if inexpensive accurate aggregation is proven. Avoid a separate large card row. Store destination is active company; hide a warehouse filter until genuine per-warehouse inventory exists.

Filters: code/reference text, supplier, date range, Pending/Ordered/Received, payment status, Reguler/Konsinyasi and terms in advanced filters. Server pagination/sort; filter changes reset page. URL keeps validated filters, not supplier contacts. Default columns above; due date, created-by and explicit due amount may be toggled/secondary. Monetary columns right aligned with tabular numerals and shared Rupiah formatter. Qty uses base units and a separate pack representation where valid; count distinct products separately from line count.

Each row links detail. Actions: View, Edit, Receive, Pay, Return, Print, Cancel only when backend-derived allowedActions and current policy permit. Received edit/cancel never shares the same UI wording as destructive delete. Consignment actions show their actual settlement rules, not ordinary cash-payment assumptions.

## Entry — `/purchase/new` and `/{id}/edit`

Dedicated wide page, not a narrow drawer. Form order:

1. Purchase information: server-generated code after save; real date input; supplier autocomplete with name/code only; supplier reference; active destination branch; Reguler/Konsinyasi; Cash/Kredit terms; due date; faktur_pajak flag; notes. Add supplier is a separate optional permissioned master action; preserve entry if lookup fails.
2. Product search: label “Cari nama, SKU, kode, atau scan barcode”; Enter selects an exact unambiguous match, arrows navigate suggestions, Escape dismisses. Show barcode type and conversion before adding. Exact pack barcode adds one pack in base units. Ambiguous barcode offers a choice and never silently selects. Debounce text searches and cancel/ignore stale responses; a failed lookup clears spinner and preserves entry.
3. Editable items: Product + code/barcode; current stock (labelled current snapshot); unit/pack factor; base quantity and pack hint; unit base price; discount; tax/expiry when applicable; subtotal; remove. Optional explicit selling-price update column/panel only with permission, clearly labelled as master-price change. No product name/pack master write occurs merely by editing receipt input.
4. Summary: distinct products, line count and base units; agreed subtotal, line/header discount, tax, charges and rounding; grand total is focal. Show only supported/approved financial components. For consignment use its approved settlement summary. Preview values are provisional until server calculation; server response replaces the preview and explains any conflict.
5. Actions: Batal; “Simpan sebagai Dipesan” or “Simpan Tertunda” for nonposting documents; primary “Simpan & Terima Barang” for explicit receipt, with stock/cost/price-effect confirmation. Existing Ordered document can use “Terima Barang”. Do not add mandatory Draft/Approval states. Initial payment only when separately authorized and rule permits.

Identical re-add offers merge, keeping editable quantity focus. Different price/unit/tax/expiry/discount/price-update attributes remain separate lines with explicit distinction. Removing an unsaved line is local. Editing saved Received data becomes a correction preview showing old→new qty, stock delta and financial/master effects, requiring reason and expectedVersion. A stale version preserves form and asks operator to compare with refreshed saved document; never overwrite silently.

Guardrails: validation on blur plus submit; positive integer quantity; exact money input preserving comma/decimal normalization through shared helpers; focusable error summary linked to row/field, `aria-invalid` and `aria-describedby`. Supplier/price validation comes from backend too. Show line-specific duplicate/invalid-unit errors. Do not disable the form permanently on a failed request.

Submission states: idle → validating → processing → committed result or known failure/uncertain outcome. Disable repeated action visually, retain commandKey until result resolved, and use “Memeriksa hasil penyimpanan…” with same-key recovery after timeout. Never offer “buat ulang” with a fresh key while outcome is uncertain. Dirty-form navigation warns before leaving; do not persist sensitive cost/supplier forms to localStorage by default. Success links saved detail/code and says whether stock was posted.

## Detail — `/purchase/{id}`

Header: code/date, supplier and active company, status/kind and payment status, posting state. Stored historical amounts remain authoritative display, with reconciliation warnings for missing masters/invalid conversions/status differences. Do not reconstruct historical stock-before from today's stock. Existing documents without new audit show “Riwayat posting terperinci belum tersedia” rather than a fabricated event.

Body: purchase information → paginated product lines → monetary summary → payments/due → linked returns/cancellations → append-only correction history with actor/time/reason/source IDs. Show snapshot cost versus current master cost separately when useful. Header total may already be net of historical returns; display the approved interpretation and avoid a second subtraction.

Action permissions come from server: Edit/Receive/Pay/Return/Print/Cancel. Print variants clearly name invoice, receiving report and surat jalan only where retained after content review. PDF shows branch and source reference, no unauthorized contacts/costs. Cancellation dialog previews quantity/value impact, reason and blocking related payments/returns; it does not promise success before stock validation.

## Return and payment screens

Return dedicated `/{id}/return` page: original document read-only, selectable original line attributes, purchased/already-returned/remaining qty, return date/reason, financial preview and stock delta. No new arbitrary products. Correction to a return previews only its delta. Consignment flow has its own approved paid/return display.

Payment panel/page: purchase due, entry date/method/amount/note, explicit settlement amount and key recovery; payment history with source references. Return-payment/refund and reversal use reviewed accounting controls and reasons; they do not reuse a generic delete icon. Restrict to exact relevant permissions.

## Responsive, accessible and state acceptance

At 1440/1280 px, use full-width compact rows and a summary alongside or below items with a visible total/action area. At 768 px, stack header fields and keep a labelled horizontal line-table scroll area. At 390 px, each item becomes a compact labelled field group or a horizontally scrollable table with preserved labels; keep page itself within viewport and primary actions reachable without obscuring inputs. Touch actions ≥44 px where practical; dense table links must still have clear focus/activation areas. Typography follows current console; avoid shrinking data to fit.

Keyboard Tab follows information→search→lines→summary→actions; Enter in scanner input never submits purchase unexpectedly. All action menus/dialogs trap/restore focus appropriately, support Escape, and announce submit/result status with live regions. Colors supplement text/icon status, never replace it. Respect reduced motion; no automatic scroll motion on every keystroke. Test zoom 200%, visible focus, contrast, long supplier/product/reference strings and both populated/empty states.

Loading: skeleton only for layout regions awaiting data; retain filters. Empty: “Belum ada pembelian untuk filter ini” and permission-aware create/reset. Errors: distinguish forbidden, unavailable, invalid fields, locked SO, stale version, ambiguous history and uncertain commit. No fake zero summary on error, no success-only toast for rejected writes. Rendered browser/device/scanner/print verification remains future T-UI/T-PRINT acceptance.
