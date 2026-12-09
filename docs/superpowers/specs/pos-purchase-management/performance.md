# Query performance and reliability audit

## Observed evidence and scope

Only bounded read-only aggregate checks and nonexecuting EXPLAIN were run against production. They had `max_statement_time=2`, ReadOnly transactions and rollback. These served narrow discovery/integrity questions, not load testing. `evidence/readonly-results.json` retains plans and individual observation times. Information_schema approximate volumes: purchase 5,840, purchaseitems 66,894, products 17,602, items 20,443, salesitems 779,501. Approximate rows differ from exact 5,882 purchase headers and are not business metrics.

| Path | Existing implementation | Evidence / issue | Proposed strategy and indexes | Expected benefit / trade-off |
|---|---|---|---|---|
| List | company filter plus YEAR/MONTH/DAY, supplier PK join, id DESC, limit | Current plan uses PRIMARY index traversal, estimated 25 rows, supplier eq_ref. Whole-date rewrite alone shows same plan; there is no measured speed-up | Half-open dates, same scopes in counts; candidate db_purchase(company_id,purchase_date,id). Stable sort purchase_date DESC,id DESC | Correctness first; selective range expected to reduce scans with index, extra index write/storage cost |
| Detail | purchaseitems WHERE purchase_id | EXPLAIN type ALL, estimated 66,894, no possible_keys | db_purchaseitems(purchase_id,item_id,id); explicit fields; paginate 50/100 | Indexed detail access expected; cannot impose unique purchase_id/item_id if new distinct-attribute lines allowed |
| Product search | unbounded SELECT *, UPPER LIKE %term%, then SELECT same product per result | EXPLAIN ALL, estimated 20,443. Query count 1+N in Purchase controller | Exact barcode/SKU/code first; projected columns once, limit 25; candidate items(company_id,custom_barcode), pack barcode, item_code and sku. Name prefix index optionally after measuring | Exact scans expected cheaper; leading-wildcard name fallback remains scan even with B-tree; added indexes slow product writes |
| Supplier lookup | view/master reads and some global latest-row queries | No independent latency baseline | supplier(company_id,status,supplier_name,id), paginated projection; return actual inserted ID, never global latest | Removes race and bounds reads; index cost must be measured |
| Counts | count_filtered fetches all matching rows; length=-1 permits unlimited data | Source-confirmed memory/network risk | COUNT(*) with identical filters; clamp pageSize ≤100; max offset 100,000 as sales pattern | Bounded server memory; large exports use dedicated limits |
| Summary | 4 separate invoice/value/paid/due queries | Source round trips; inconsistent scope/status | One conditional aggregate query, no line join multiplication; optional separate filtered line qty aggregate | Fewer round trips expected; same-date snapshot consistency; quantities unavailable if incomplete lines |
| Receive | every line: lookup, 5 SUMs including salesitems, cache update, product lookup/update, price updates | Source grows ≥5 aggregate queries per line, sales table large; transactions can hold locks while scanning | Batch validate/lock item IDs, insert lines in chunks, atomic stock deltas, bounded products mapping lookups, no full-history recompute in posting | Work proportional to receipt size; valid only after historical cache baseline and writer fence |
| Supplier payment | SUM all payments/header dues, delete/rebuild supplier cache | purchasepayments has PK only; supplier refresh scans | purchasepayments(purchase_id,id); purchase(company_id,supplier_id,purchase_status,id); serialize supplier; preserve approved projection | Less scanning expected; additional lock contention for same supplier |
| Returns/reporting | raw payment join fans out headers; repeated report loops | Source correctness defect, no live benchmark | Preaggregate payment sums or EXISTS; return items(purchase_id,item_id), return header(purchase_id,id) | Correct totals and less fan-out; join plan must be compared with existing indexes |

Every proposed index is **review-only**. Check SHOW INDEX immediately before migration, retain any equivalent existing index, and compare cardinality/plan on a current isolated restore. Do not add all suggested search indexes without measuring lookup mix. No forced STRAIGHT_JOIN is proposed just because a previous stock-opname optimization used one.

## Safe benchmark plan (T-PERF / NFR-001)

During the audit, Docker was unavailable. The observed production read-only check times (roughly 0.1–183 ms each) were single statements under uncontrolled load. The local implementation rehearsal below adds repeated database timing and plans for the current read repository.

On a pinned authorized local/staging restore with synthetic names/references, preserve production-equivalent schema and volume/skew. Test 25/100-row list pages, selective and broad dates, exact barcode and name prefix/fallback, 1/50/200-line receipts, repeated identical and conflicting keys, 2/10 operators and same-item stock contention. Warm up 20 requests, measure at least 200 per scenario, record cold samples separately; report p50/p95/p99, errors, query count, rows examined, transaction duration, item lock wait, deadlocks, rollback count and pool occupancy. Record MariaDB/Node/version, indexes, hardware, dataset counts and both SQL variants.

Proposed acceptance budgets, **not measured claims**: list ≤4 business queries plus existing auth reads, product search 1 bounded business query, submit ≤fixed validation/header/payment queries + O(distinct items/batch count), and no SUM of full sales history per posted item. Establish latency gates from that baseline: default suggested list/search p95 ≤500 ms and 50-line submit p95 ≤2 s at agreed load; if baseline cannot support them, document measured capacity and obtain an operational target before release. Lock target and retry ceiling must fit existing 15-second transaction limits and the shared pool budget, not silently increase them.

Use ANALYZE/expensive execution diagnostics only on staging. Index dry run must measure write overhead, disk growth and metadata-lock duration; stop if it blocks normal staging readers longer than the agreed window. Candidate online DDL syntax must be tested against actual MariaDB version/engine before production scheduling.

## Local repository SQL comparison

The offline copy of the local staging volume ran MariaDB 11.4.13 with Docker networking disabled. Queries and parameter positions came from the current `PrismaPurchaseReadRepository`. Sampling parameters were selected within that copy, and the comparison retained timings and plans without business values. Each shape used 20 warm-up executions and 200 measured executions in a read-only transaction using `ANALYZE FORMAT=JSON`. The server was restarted with an empty InnoDB buffer pool between index phases. The first samples include earlier setup queries, sequential cache warming and the host filesystem cache. Times cover MariaDB optimization and execution, and API and operator capacity remain separate acceptance checks.

| Query | First observation, ms before → after | Warm p95, ms before → after | Plan observation |
|---|---:|---:|---|
| 30-day list summary | 12.055 → 11.612 | 0.392 → 1.181 | Existing company/date range, 66 header rows examined |
| 30-day list, 25 per page | 130.855 → 30.864 | 2.579 → 4.206 | Existing company/date range. The line aggregate switched keys and examined the same 237 lines. |
| Supplier/status summary | 23.735 → 45.807 | 2.318 → 3.485 | Existing supplier key, 199 headers examined |
| Supplier/status list, 100 per page | 84.768 → 183.618 | 5.935 → 6.099 | Existing supplier key and the new line aggregate key, with 456 lines examined in both runs |
| Exact product barcode | 54.518 → 18.203 | 0.299 → 0.122 | Existing barcode index merge, one item examined |
| Product text fallback | 113.744 → 86.966 | 19.986 → 13.792 | Existing company/status key, 5,124 item rows examined |
| Supplier lookup | 1.895 → 0.212 | 0.335 → 0.249 | Unchanged scan of 234 supplier rows |
| Return quantity guard on a header without related lines | 66.908 → 1.260 | 5.995 → 0.264 | The return-line lookup switched from a 6,750-row scan to indexed access |

The warm detail repeat used a 32-line purchase with a supplier return. The header p95 was 0.031 → 0.017 ms, the aggregate 0.117 → 0.093 ms, and the first page of lines 0.080 → 0.090 ms. Those queries kept their existing primary or purchase-ID access. The return quantity guard p95 was 1.515 → 0.104 ms. The relevant plan step changed from scanning 6,750 return lines to reading 32 matching return lines using the new return indexes.

Local timing varied even when the same index and row counts were used. The return-line indexes changed the amount of work for the sampled detail guard. Review the index write costs and metadata lock rehearsal before selecting a production bundle. [Migration rehearsal](migration-release.md)
