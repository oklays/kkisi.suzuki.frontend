# Performance benchmark

## Phase 2: isolated repository benchmark

Measured in the disposable local MariaDB 11.4 purchase fixture using the real Prisma read and command repositories. Read paths used 10 warmups plus 50 samples. Each write case used five warmups plus 20 samples. Statement counts include transaction control statements and session lock configuration. The benchmark performed synthetic writes with the explicit isolated fixture opt-in.

| Operation | Equivalent baseline | Local p50 / p95 / p99 (ms) | Median statements |
|---|---|---:|---:|
| history | No comparable end-to-end baseline | 2.25 / 4.1 / 4.34 | 5 |
| detail | No comparable end-to-end baseline | 3.35 / 5.79 / 9.64 | 9 |
| product-text | No comparable end-to-end baseline | 0.81 / 1.25 / 1.39 | 2 |
| barcode-exact | No comparable end-to-end baseline | 0.4 / 0.51 / 0.61 | 1 |
| supplier | No comparable end-to-end baseline | 0.35 / 0.67 / 0.88 | 1 |
| create and receive | No comparable end-to-end baseline | 11.86 / 17.45 / 20.51 | 27 |
| receive 50 lines for one item | No comparable end-to-end baseline | 15.59 / 18.84 / 19.98 | 27 |
| two concurrent receipts | No comparable end-to-end baseline | 19.39 / 22.56 / 28.94 | 54 |
| correct | No comparable end-to-end baseline | 10.8 / 14.47 / 16.44 | 27 |
| return | No comparable end-to-end baseline | 11.33 / 13.16 / 13.98 | 31 |
| payment | No comparable end-to-end baseline | 7.98 / 24.04 / 28.22 | 22 |


The benchmark excludes HTTP, auth, browser render, production data, external writers and a multi-item receipt with realistic product cardinality. The 50-line receipt deliberately uses one item. Prisma's integer-millisecond driver instrumentation reported stock UPDATE p95 below its measurement resolution. This does not establish an InnoDB lock-duration bound. The same-item pair timing includes both command transactions across separate sessions. Text search can perform one bounded exact-barcode lookup followed by one bounded projected fallback. A single-query target remains open for text fallback, where removing the indexed fast path could make common scanner traffic more expensive.

The staged-copy SQL comparison in [performance.md](../performance.md) is the separate before/after experiment. For the nonempty return guard, warm p95 moved from 1.515 to 0.104 ms using the candidate return index, which reduced examined return lines from approximately 6,750 to 32. List, supplier and product plans did not establish a reliable timing improvement on the measured copy. Full HTTP and write benchmarks at equivalent operational volume and contention remain release work.

Run from the feature worktree with the privately generated fixture environment file:

```sh
PURCHASE_BENCHMARK=1 PURCHASE_BENCHMARK_WRITES=1 PURCHASE_STAGING_WRITES=1 PURCHASE_WRITE_DATABASE=kkisi_purchase_staging   node --env-file=<isolated-fixture-env> --experimental-strip-types apps/web/tests/purchase-performance.mjs
```

Omit PURCHASE_BENCHMARK_WRITES for the read-only measurement. The process prints aggregate timings and statement counts only.

## Phase 3: production-volume benchmark (WS-14)

### Setup

| Item | Value |
|---|---|
| Database | `kkisi_purchase_perf`, an isolated clone of the staging copy (about 33 days old) on MariaDB 11.4.13, local Docker on an M2 laptop |
| Volume | About 741,700 sales lines, 225,700 sales, 62,500 purchase lines, 5,500 purchases, 20,100 items, 17,400 mobile products, 5,800 stock entries |
| Script | `apps/web/tests/purchase-performance-volume.mjs` (`PURCHASE_VOLUME_URL`, `PURCHASE_VOLUME_STATE`) |
| Samples | 30 per read (10 for the slowest S0/S1 write-path checks at 128 MB), after one cold run |
| What it measures | The SQL the repositories run. Not HTTP, auth or rendering. |

Index states:

- **S0:** primary keys only, as on production after the 2026-10-30 refresh.
- **S1:** S0 + `002_purchase_indexes.sql`.
- **S2:** S1 + a first, non-covering version of 005.
- **S2c:** S1 + the covering `005_stock_source_indexes.sql` now in the repository.

The production InnoDB buffer pool size is unknown, so the states were measured at 128 MB and at 1 GB.

### Results, buffer pool 128 MB (p50 / p95 / p99, ms)

| Query | S0 | S1 | S2 | S2c |
|---|---:|---:|---:|---:|
| List, latest month | 17.7 / 20.1 / 22.2 | 2.7 / 3.6 / 4.7 | 5.5 / 25.7 / 60.2 | 2.7 / 14.2 / 19.2 |
| List, 90 days | 17.8 / 22.2 / 24.2 | 3.1 / 4.2 / 5.3 | 3.0 / 12.8 / 43.5 | 3.4 / 5.4 / 6.1 |
| Detail, largest document (130 lines) | 29.0 / 36.3 / 43.0 | 3.9 / 6.3 / 6.4 | 3.3 / 4.7 / 5.3 | 3.7 / 5.8 / 14.2 |
| Lookup, exact barcode | 6.2 / 9.7 / 10.0 | 6.3 / 8.7 / 9.0 | 4.1 / 5.0 / 5.2 | 4.1 / 5.3 / 5.4 |
| Lookup, product text | 12.9 / 23.4 / 71.0 | 12.6 / 49.6 / 58.6 | 9.9 / 12.6 / 12.8 | 9.0 / 10.6 / 10.8 |
| Lookup, supplier text | 0.5 / 1.6 / 1.8 | 0.4 / 1.3 / 1.3 | 0.4 / 0.7 / 1.3 | 0.5 / 0.7 / 2.2 |
| Write path: five-source check, 1 item | 347 / 472 / 472 | 351 / 424 / 424 | 12.7 / 15.7 / 17.0 | 6.5 / 9.4 / 9.5 |
| Write path: five-source check, 50 items | 507 / 576 / 576 | 497 / 587 / 587 | **2,532 / 8,204 / 8,204** | 101 / 155 / 164 |
| Write path: barcode projection, 50 items | 162 / 228 / 237 | 159 / 236 / 239 | 171 / 212 / 214 | 163 / 250 / 250 |
| Write path: reversal choices, largest document | 15.2 / 19.1 / 28.2 | 1.4 / 3.4 / 3.5 | 2.8 / 7.5 / 8.7 | 1.5 / 3.0 / 3.3 |

### Results, buffer pool 1 GB (p50 / p95 / p99, ms)

| Query | S0 | S1 | S2c |
|---|---:|---:|---:|
| List, latest month | 18.0 / 22.4 / 25.5 | 2.6 / 3.9 / 5.0 | 2.6 / 3.8 / 4.4 |
| Detail, largest document | 33.5 / 55.0 / 73.8 | 3.1 / 4.8 / 5.2 | 3.3 / 5.0 / 6.5 |
| Five-source check, 1 item | 122 / 203 / 228 | 95 / 151 / 198 | 6.4 / 10.1 / 11.5 |
| Five-source check, 50 items | 183 / 281 / 291 | 165 / 184 / 210 | 98 / 121 / 171 |
| Barcode projection, 50 items | 188 / 292 / 318 | 160 / 176 / 199 | 138 / 166 / 189 |
| Reversal choices | 20.5 / 57.4 / 139 | 1.1 / 2.6 / 4.4 | 1.4 / 2.4 / 2.5 |

### Query plans (EXPLAIN)

| Query | S0 | S2c |
|---|---|---|
| Five-source check, 1 item | Full scans: sales lines (~742k rows), purchase lines (~62.5k), stock entries (~5.8k), sales-return lines | `ref` on `idx_nx_salesitems_item`, `idx_nx_purchaseitems_item`, `idx_nx_stockentry_item`, `idx_nx_salesitemsreturn_item`; ~83 purchase lines for the item |
| Barcode projection, 50 items | Full scan of `products` (~17.4k) and of the owner `db_items` (~20k) | `ref` on `idx_nx_products_owner_code`; the owner subquery still scans `db_items` (~20k) |
| Reversal choices | Primary-key index scan | `ref` on `idx_purchase_items_doc` (130 rows) |

### Findings

1. **002 is worth applying.** List, detail and reversal reads drop from 15–33 ms to about 1–4 ms at either buffer size.
2. **The write path needs covering keys on the stock sources.** Without them, each Next.js write spends about 100–500 ms in the five-source check, holding the company lock that long. With the covering 005, that is 6–10 ms for one item and about 100 ms for 50 items.
3. **A non-covering index made things worse.** S2 used the new key, then fetched each of thousands of sales rows by primary key: 2.5 s p50 and 8.2 s p95 for 50 items at 128 MB. This is why 005 is covering, and why it stays review-only until a DBA checks it against production memory and write load.
4. **The barcode projection stays at about 140–250 ms.** The cost is a subquery that converts and compares item codes over all 20k items, not a missing index. Fixing it means changing the SQL. Recorded as a finding; no change made in Phase 3.
5. **Fence overhead** (fixture A/B, two runs each, p50 ms):

| Command | No fence (run 1 / 2) | Fence (run 1 / 2) |
|---|---|---|
| Create and receive | 13.4 / 16.5 | 16.1 / 19.7 |
| Correct | 17.7 / 20.7 | 22.6 / 24.2 |
| Return | 13.6 / 16.8 | 17.0 / 17.6 |
| Payment | 9.1 / 10.1 | 9.7 / 11.0 |
| Two concurrent receipts | 29.1 / 39.8 | 35.6 / 42.8 |

The triggers add about 1–5 ms per command. That is about the same size as the drift between two runs of the same setup, so treat it as an estimate, not a precise cost.

### Not measured

- HTTP end-to-end latency at volume and under concurrent users.
- Production hardware and buffer pool (P3-03).
- The effect of 005 on POS insert speed under real write load.
