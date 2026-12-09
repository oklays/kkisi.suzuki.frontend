# UI/UX acceptance report (WS-15)

Tested on 10 December 2026 with Playwright and Google Chrome against a local Next.js dev server and the synthetic fixture, with `PURCHASE_FINANCIAL_POLICY=baseline-v1`. Earlier results are in [BROWSER_ACCEPTANCE.md](BROWSER_ACCEPTANCE.md). Screenshots are kept locally in `.local/purchase-verification/phase3/screens/` because they show fixture data; they are not committed.

## Automated browser runs (last run: `browser-4.log`, `browser-actions-4.log`)

| Suite | Covers | Result |
|---|---|---|
| `purchase-browser.mjs` | Company scope, list, detail, payment rows, report, `.xlsx` export link and file, empty state, form-created document, D-03 discounts and charges (Rp2.550 on screen and in the database) | Pass |
| `purchase-actions-browser.mjs` | Return after a lost response, payment, cancellation retried with the same key, stale version, correction delta, POS stock visibility, D-04 return of a paid purchase with the supplier-credit message | Pass |

## Layout

| Check | Pages | Result |
|---|---|---|
| 390 px | List, create form | No page-level horizontal scroll; tables scroll inside a labelled region |
| 768 px | List | Same |
| 1280 px | List | Same |
| 1440 px | List, detail | Same |
| 200% zoom | List, detail, new purchase, report | No horizontal scroll |

The 200% check halves the CSS viewport (640 × 475 for a 1280 × 950 window). This gives the same layout width as browser zoom, but it was not done with Chrome's zoom control and it does not test text-only zoom.

## Behaviour checked in the browser

- Discount, document discount and other-charges fields appear only when the financial policy is on, and the breakdown matches the saved total.
- Return and cancellation screens explain the effect before saving, including "Selisih RpX menjadi kredit pemasok" when a paid purchase is returned.
- After a full reversal, the document offers no further return or correction.
- The report offers "Unduh Excel" with the same filters as the screen. Over 5,000 rows it shows a limit message instead of the link.
- Error codes have Indonesian messages, for example `CLOSED_PERIOD` and `WRITER_FENCED`.

## Print audit

The Next.js PDF has three variants: `invoice` (Faktur pembelian), `rr` (Laporan penerimaan barang) and `surat-jalan` (no prices). They were compared field by field with the deployed legacy views `print-purchase-invoice.php` (RR) and `print-purchase-invoice_surjal.php` (FAKTUR).

| Field | Legacy RR | Legacy FAKTUR | Next.js | Status |
|---|---|---|---|---|
| Store name | Yes | Yes | Yes | Same |
| Store logo and address | Yes | Yes | No | Gap |
| Supplier, invoice number, date | Yes | Yes | Yes | Same |
| Supplier's invoice number | "No. Faktur Supplier" | Same | "Referensi" | Same field, different label |
| Item name, quantity | Yes (CTN/PCS) | Yes | Base quantity only | Gap: pack quantity not shown |
| Purchase price, line total | Yes | Yes | Yes (not on surat jalan) | Same |
| Selling price | Yes | No | No | Gap (RR) |
| Returned quantity | Yes | Yes | No | Gap |
| Line discount % | Yes | Yes | No | Gap |
| Subtotal, discount, charges, total | Yes | Yes | Yes | Same |
| Rounding | Yes | Yes | No | Gap |
| Paid, remaining | Yes | Yes | No | Gap |
| Tax invoice note | When taxed | Same | No | Gap |
| Signatures | Diterima Oleh, Menyetujui, Admin | Same | Petugas toko, Penerima (RR and surat jalan only) | Different |
| Historical data warning | No | No | Yes | Added |
| Page numbers | No | No | Yes | Added |

The gaps are recorded as decision P3-05. They were not fixed in Phase 3 because the owner has not said which layout the store uses.

## Hardware: not tested

No barcode scanner, receipt printer or A4 printer was connected. The browser suites type barcodes from the keyboard, which is how most USB scanners behave, and check that the PDF downloads, not that it prints. **Hardware acceptance remains a release gate.** Nothing here claims a hardware result.

## Remaining UI work

1. Owner review of the print layout and the gaps above.
2. Scanner test on the store's device: scan into the product field, repeat scans, scan while a lookup is pending.
3. Printing on the store's printers, A4 and any thermal printer used for receiving.
4. UAT with store staff on a production-like copy.
