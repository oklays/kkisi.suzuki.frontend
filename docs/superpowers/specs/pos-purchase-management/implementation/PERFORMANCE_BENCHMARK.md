# Isolated repository performance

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
