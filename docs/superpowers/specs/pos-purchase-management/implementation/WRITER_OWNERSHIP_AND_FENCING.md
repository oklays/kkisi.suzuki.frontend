# Writer ownership and fencing (D-01)

**P0 gate status: NOT PASSED for production.** The fence is implemented and verified on the local fixture and on the clone of the staging copy. It has never been installed on the production database, and the production prerequisites below are unverified.

## Why a fence is needed

Legacy `Pos_model::update_items_quantity` recomputes `db_items.stock` absolutely from the five sources, without locks. Two separate SQL sessions reproduced the effect: a Next.js sale moved stock from 100 to 95, and a stale legacy-style rewrite then set it back to 100 while the sources still added up to 95. An application mutex cannot prevent this, because the legacy PHP code does not use it. The fence moves the guarantee into the database.

## Design (`apps/web/db/purchase/004_writer_fence.sql`)

| Object | Purpose |
|---|---|
| `nx_writer_fence(company_id, domain, owner, epoch, …)` | Current owner per company and domain. A missing row means `legacy`. |
| `nx_writer_account(account, domain)` | Database accounts registered as Next.js writers for a domain, or as `operator`. |
| `nx_writer_fence_log` | Append-only history of every ownership change. |
| `nx_writer_permitted(company, domain)` | Reads the fence row with a shared lock and decides. |
| `nx_purchase_domain(kind)` | `Konsinyasi` → `consignment`; anything else, including NULL → `purchase`. |
| `nx_fence_assert`, `nx_fence_assert_projection` | Raise `NX_WRITER_FENCED <domain>`. |
| 36 `nx_fence_*` triggers + 3 `nx_account_*` triggers | Enforcement on the business tables and on the fence tables themselves. |

### Domains and tables

| Domain | Tables (INSERT, UPDATE, DELETE triggers unless noted) |
|---|---|
| purchase (Reguler) | `db_purchase`, `db_purchaseitems`, `db_purchasepayments`, `db_purchasereturn`, `db_purchaseitemsreturn`, `db_purchasepaymentsreturn`. Child rows take company and kind from their header, because legacy payment inserts omit `company_id`. |
| consignment (Konsinyasi) | The same six tables, for Konsinyasi documents |
| purchase or consignment | `db_supplier_payments`, the projection legacy rebuilds per supplier after a payment of either kind |
| stock | `db_items` (UPDATE only, and only when `stock` changes; PPOB balance item excluded), `db_stockentry`, `db_salesitems`, `db_salesitemsreturn` |

UPDATE triggers check both the old and the new row. Moving a row to another document or changing its kind needs both owners to permit it.

### Owners and transitions

| Owner | Who may write |
|---|---|
| `legacy` (default) | Purchase and consignment: any account except registered Next.js purchase accounts. Stock: everyone (today's coexistence). |
| `frozen` | Nobody |
| `nextjs` | Only accounts registered for that domain |

Ownership changes only from `legacy` or `nextjs` to `frozen`, and from `frozen` to either, with the epoch rising by exactly 1. Rows are never deleted. Only the schema owner or a registered operator may change ownership or registrations. A change takes the exclusive row lock, so it waits until every in-flight guarded transaction for that company ends; every later write sees the new owner.

### Application layer

Each Next.js command reads the company's purchase fence row inside its transaction. If Next.js does not own the domain, the command answers `WRITER_FENCED` (HTTP 423) before writing. A database refusal (`NX_WRITER_FENCED`) is mapped to the same code. Writes also need `PURCHASE_WRITES_ENABLED=1` and the production deployment allowlist. `PURCHASE_MODULE_ENABLED` alone never enables writes.

## Evidence (isolated fixture, real accounts)

| Test | Result |
|---|---|
| `purchase-fence.test.mjs`: the writer is refused while it does not own the domain | Pass |
| Ownership moves only through `frozen`; the operator cannot skip epochs; non-operators cannot change ownership | Pass |
| A transfer waits for an in-flight legacy transaction, then every write sees the new owner | Pass |
| A Next.js-owned stock domain refuses legacy stock writes and admits only registered stock writers | Pass |
| D-05: consignment stays with legacy while Next.js owns regular purchases. Legacy writes consignment headers, lines and payments; the Next.js writer is refused (`NX_WRITER_FENCED consignment`) and the repository returns `UNSUPPORTED_POLICY`; kind changes are refused; the shared projection follows either owner. | Pass |
| `purchase-cross-module.test.mjs`: a schema-wide inventory account (production-like grants) cannot change the fence or write Next.js-owned purchases | Pass |
| A stale legacy recompute is detected (`HISTORICAL_RECONCILIATION_REQUIRED`), healed, and refused once Next.js owns the stock domain | Pass |
| Install, repeat, partial failure and rollback on the production-volume clone | Pass; see [MIGRATION_REHEARSAL_REPORT.md](MIGRATION_REHEARSAL_REPORT.md) |
| Write overhead | About 1–5 ms p50 per command on the fixture, the same order as run-to-run drift; see [PERFORMANCE_BENCHMARK.md](PERFORMANCE_BENCHMARK.md) |

## Not covered by the fence

| Writer or table | Status |
|---|---|
| `products.current_stock` (mobile projection) | Not fenced. Legacy updates it after each recompute; the Next.js POS does not. It can lag. |
| `db_sales` header, `db_salespayments` | Not fenced. They do not enter the stock formula. |
| `db_items` columns other than `stock` (prices, `status_so`) | Not fenced. Price changes need `items_edit`, and the purchase writer applies them in the same transaction. |
| `proc_stock_opname` and other stored procedures, cron, external tools | Unknown. The procedure definition was unreadable in the audit (D-08). |
| Legacy reading stale stock | Not a write; unaffected |

## Production prerequisites (all unverified)

1. An account with `TRIGGER`, `CREATE ROUTINE` and `ALTER ROUTINE` privileges applies 004. With binary logging on, creating these functions also needs `SUPER` or `log_bin_trust_function_creators = 1`. The DBA decides which.
2. The legacy application account is neither the definer of the fence objects nor registered in `nx_writer_account`. Otherwise legacy could change ownership.
3. An inventory of every account that writes the fenced tables, including stored procedures and external jobs.
4. 004 applied in a quiet window. It needs a metadata lock on each table and gives up after 3 s instead of blocking the POS.
5. Fence rehearsal on a fresh production snapshot, with the legacy application running against it.

Until all five are done and signed, the P0 writer-ownership gate stays NOT PASSED.
