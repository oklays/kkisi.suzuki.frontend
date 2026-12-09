# Cross-module integration report (WS-12)

The purchase writer shares the stock cache, the five stock sources, item master prices and the supplier balances with other modules. This report lists each shared effect and how it was checked. Every check used the real application adapters with their own database accounts and grants, and an independent SQL oracle that recomputes stock from the five sources (`stock()` / `sources()` in `tests/purchase-cross-module.test.mjs`).

## Fixture

`apps/web/db/purchase/fixture_cross_module.sql` adds four synthetic items (Return, Opname, Adjustment and Legacy-Recompute race items) with an opening stock of 500 each. It also adds the structure of `db_salespaymentsreturn`, `db_category` and `db_brands`, copied from the staging snapshot DDL without rows. `fixture_cross_module_grants.sql.tpl` creates three accounts with the same grants their production counterparts use:

| Account | Grants modelled on | Registered fence domain |
|---|---|---|
| `purchase_fixture_return` | `setup-return-write.mjs` (sales return writer) | stock |
| `purchase_fixture_inv` | Production inventory account: SELECT, INSERT, UPDATE, DELETE on the whole schema | stock |
| `purchase_fixture_product` | `setup-product-write.mjs` (product editor) | stock |

Passwords are generated per run and kept in a private file outside the repository.

## Shared effects and results

| Other module | Shared data | How it was checked | Result |
|---|---|---|---|
| POS checkout (Next.js) | `db_items.stock`, `db_salesitems` | Purchase and POS writes on the same item, plus the 15-write burst | Stock always equals the five sources |
| Sales return (Next.js) | `db_items.stock`, `db_salesitemsreturn` | 6 rounds: a receipt of 5 and a return of 2 on the same item, concurrently | Stock = before + 7 every round; neither write lost |
| Stock opname (Next.js) | `status_so`, counted quantity, `db_stockentry` adjustment | 6 rounds: receipt vs count, then receipt vs approval | See the opname table below; no receipt lost or doubled |
| Product stock adjustment (Next.js) | Absolute stock set guarded by a revision hash of the row | 8 rounds: an adjustment prepared before a receipt | The adjustment is refused with `PRODUCT_CHANGED`, or the receipt lands on top of it; never an overwrite |
| Legacy recompute (PHP `update_items_quantity`) | Absolute stock rewrite | A stale rewrite simulated with the legacy account | Detected as `HISTORICAL_RECONCILIATION_REQUIRED`, healed by recompute, then refused (`NX_WRITER_FENCED stock`) once Next.js owns the stock domain |
| Inventory account with schema-wide DML | Fence tables and purchase tables | Direct writes as that account | Cannot change the fence; refused on Next.js-owned purchases |
| Supplier payments projection (`db_supplier_payments`) | Rebuilt by legacy after any payment | D-05 fence test | Accepted from whichever side owns regular or consignment purchases |
| Mobile product projection (`products.current_stock`) | Stock copy for the PWA | Purchase updates it in the same transaction; POS does not | Can lag after a later POS sale. Known, not fixed in this phase |
| Item master prices | Cost and selling price | `purchase-db.test.mjs` price test | Changed only with `items_edit` and only from the latest receipt |
| Reports (HPP) | Received purchase totals between opname valuations | Not exercised | Open: report readers were not traced |

### Opname orderings observed (last run)

| Ordering | Count | What the test asserts |
|---|---:|---|
| Receipt committed before the count | 3 | The count's system quantity includes the receipt |
| Count committed first; receipt refused | 3 | `ITEM_LOCKED`; system quantity excludes it |
| Approval committed first; late receipt posts | 5 | Stock = counted + 4 |
| Late receipt refused before approval | 1 | `ITEM_LOCKED`; stock = counted |

In every round the posted adjustment equals counted − captured system quantity, so a receipt is neither lost nor counted twice.

### Adjustment orderings observed (last run)

Adjustment first: 4. Receipt first: 4. Both orderings ran in the same run, so both code paths were exercised.

## Not covered

- Legacy PHP running for real against the fixture. The stale rewrite is simulated with SQL from the legacy account.
- Consignment flows from legacy alongside Next.js regular purchases. The fence test covers the database side only.
- KOSIPA, PPOB and the warehouse preview. They do not write the five stock sources for purchase items.
- Production. Nothing in this report ran on production.
