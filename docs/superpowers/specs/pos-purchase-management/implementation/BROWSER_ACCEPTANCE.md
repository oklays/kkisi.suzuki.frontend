# Browser acceptance for Purchase

Tested on 9 December 2026 WIB with Playwright and installed Google Chrome, using the Next.js dev server on `http://127.0.0.1:3578` and a disposable MariaDB fixture on loopback. Session and permissions were served by the application. Every displayed record belongs to the synthetic staging fixture.

## Setup and execution

Load the disposable business schema and metadata, then apply [the browser fixture](../../../../../apps/web/db/purchase/fixture_browser.sql) to `kkisi_purchase_staging`. Configure the separate local auth schema with the authenticated fixture operator `purchase_fixture_operator`. Keep generated credentials and the auth secret in a private dotenv file. Provide `APP_ENV=local`, `CONSOLE_ENABLED=true`, `PURCHASE_MODULE_ENABLED=true` to the dev server, `PURCHASE_METADATA_READS=1`, `APP_ORIGIN`, `PURCHASE_BROWSER_USER` and `PURCHASE_BROWSER_PASSWORD` in the browser environment. The synthetic save check also uses the approved staging write account, database and flags.

```sh
PURCHASE_BROWSER_MUTATE=1 PURCHASE_BROWSER_SCREENSHOTS=/tmp/kkisi-purchase-browser-shots \
  node --env-file=/path/to/private/purchase-browser.env apps/web/tests/purchase-browser.mjs
```

Run the same command without `PURCHASE_BROWSER_MUTATE` to test read and print within the disposable fixture. When screenshot capture is enabled, the browser also opens and fills the staging entry form. The development overlay is hidden for screenshot capture.

## Observed results

| Surface | Observed |
| --- | --- |
| Navigation and branch scope | The signed-in operator opened **Pembelian** and saw the active branch. The first branch’s document appeared and the second branch’s document was absent. Direct detail lookup for the second branch returned 404. |
| List, pagination count and summary | Filtering on the synthetic reference and the same start/end date displayed one document and Rp500. Two associated payment rows did not multiply the header total. The browser displayed the empty state for a search with no matches. |
| Detail and payment history | Detail showed the saved header and exact total despite missing master records. It displayed the missing product ID, status mismatch and unavailable posting history. Payment history displayed separate Rp100 and Rp200 rows. |
| Report and print | The report showed the same matching document. Invoice, laporan penerimaan and surat jalan each returned 200 with an application/pdf body and private no-store caching. The other branch’s invoice returned 404. |
| Entry | Supplier lookup and the keyboard barcode path selected the fixture masters. The browser entered three base units, saved the purchase as Dipesan and opened its versioned detail with status **Stok belum diposting**. |
| Responsive layout | Screen widths of 390, 768, 1280 and 1440 CSS px all kept page-level horizontal scrolling off. Mobile tables scroll inside their labelled region. |

This exercise used keyboard input to represent a scanner and checked the PDF response from the application. Physical scanner and printer proof, true browser 200% zoom, production data and production release remain outside this browser result.

## Detail actions (rerun by Claude, 9 December 2026)

[purchase-actions-browser.mjs](../../../../../apps/web/tests/purchase-actions-browser.mjs) moves Codex's temporary action script into the repository. It refuses any target other than the loopback `kkisi_purchase_staging` fixture and requires `PURCHASE_BROWSER_MUTATE=1`. After each flow it compares `db_items.stock` with an independent five-source SQL query through the reader account.

```sh
PURCHASE_BROWSER_MUTATE=1 node --env-file=/path/to/private/purchase-browser.env apps/web/tests/purchase-actions-browser.mjs
```

| Flow | Observed on the dev server with the module flag on |
| --- | --- |
| Receipt visible to POS | Receiving 3 units raised the cache by 3, matching the five sources. `GET /api/pos/products?barcode=` returned 200 with the new stock. |
| Return with a lost response | The command committed, the browser lost the response, and "Periksa hasil" recovered the saved outcome. The database held one return and stock fell by exactly 1. The panel then showed "Sudah diretur 1 · Sisa 2". |
| Payment | A Rp500 partial payment saved. `paid_amount` read back as 500.00, and the document stopped offering further returns. |
| Cancellation retried with the same key | The first request was aborted. "Kirim ulang permintaan yang sama" sent the identical body and key. Stock returned to its value before the receipt, the metadata state became `reversed`, and the 390 px dialog had no overflow. |
| Stale version | A competing payment changed the version while the return form was open. Saving showed "Pembelian telah berubah", kept the typed reason, and changed neither stock nor return rows. |
| Correction 3 → 8 | The edit screen previewed +5. Saving produced version 2, and stock rose by exactly 5. |

Claude also restyled the correction screen with the module's existing field, notice and button classes, and separated the time and source lines in the posting history. Both suites passed again after those changes.

## Screenshots

- [Purchase list, 390 px](screenshots/purchase-list-390.png)
- [Purchase list, 768 px](screenshots/purchase-list-768.png)
- [Purchase list, 1280 px](screenshots/purchase-list-1280.png)
- [Purchase list, 1440 px](screenshots/purchase-list-1440.png)
- [Purchase detail, 1440 px](screenshots/purchase-detail-1440.png)
- [Purchase entry form, 390 px](screenshots/purchase-create-390.png)
- [Return preview, 1440 px](screenshots/return-preview-1440.png)
- [Payment, 1440 px](screenshots/payment-1440.png)
- [Cancellation preview, 390 px](screenshots/cancel-preview-390.png)
- [Correction delta, 1440 px](screenshots/correction-delta-1440.png)
