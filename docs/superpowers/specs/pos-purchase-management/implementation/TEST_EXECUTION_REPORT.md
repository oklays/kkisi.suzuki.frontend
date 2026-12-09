# Test execution report

Final runs on 10 December 2026, in the feature worktree at the Phase 3 head. Logs are in `.local/purchase-verification/phase3/` (ignored by Git).

## Repository gates

| Command | Exit | Result | Log |
|---|---|---|---|
| `pnpm lint` | 0 | 0 errors, 6 warnings, all in files outside Pembelian (POS `TransactionPanel.tsx`, two POS/inventory tests, one KOSIPA test) | `final-lint.log` |
| `pnpm typecheck` | 0 | All packages | `final-typecheck.log` |
| `pnpm test` | 0 | Domain 454 pass; application 250 pass; mobile 57 pass; web 625 pass, 276 skipped; 0 failed anywhere | `final-test.log` |
| `pnpm build` | 0 | All 11 purchase API routes and 8 pages built. One warning (`process.exit` in `instrumentation.ts`), also present before this feature. | `final-build.log` |

`pnpm test` ran with the database variables unset, so database suites skip there and run separately below.

## Database suites (isolated fixture, sequential)

| Suite | Tests | Result |
|---|---:|---|
| `purchase-fence.test.mjs` | 5 | Pass |
| `purchase-db.test.mjs` | 4 | Pass (fixture item 5 re-negated first; see below) |
| `purchase-migration.test.mjs` | 1 | Pass |
| `purchase-financial-db.test.mjs` | 4 | Pass |
| `purchase-cross-module.test.mjs` | 6 | Pass |
| **Combined run** (`db-all-5.log`) | **20** | **20 pass, 0 skipped** |
| `purchase-reconciliation.test.mjs` with the reconciliation fixture (`reconcile-1.log`) | 2 | Pass |

Fixture item 5 models a negative balance left by legacy writers. Writer grants cannot recreate it, so each run consumes it. Before the final run it was restored with a root-only stock entry on the local fixture. The test reports a skip, not a pass, when the fixture is consumed.

## Browser suites

| Suite | Result | Log |
|---|---|---|
| `purchase-browser.mjs` (with `PURCHASE_BROWSER_MUTATE=1`, `baseline-v1`) | Pass at 390, 768, 1280, 1440 px and 200% zoom, including the `.xlsx` export | `browser-4.log` |
| `purchase-actions-browser.mjs` | Pass with five-source stock checks | `browser-actions-4.log` |

## Volume and rehearsal scripts

| Script | Result |
|---|---|
| `purchase-performance-volume.mjs` in states S0, S1, S2, S2c at 128 MB and 1 GB | See [PERFORMANCE_BENCHMARK.md](PERFORMANCE_BENCHMARK.md) |
| 002, 004, 005 forward, repeat, partial failure and rollback | See [MIGRATION_REHEARSAL_REPORT.md](MIGRATION_REHEARSAL_REPORT.md) |
| H-05 aggregate query | Reproduced the earlier figures exactly (`h05-report.log`) |

## Skipped-test audit

The web suite has 901 tests: 625 pass, 276 skip. Each skip was assigned to its file (`skip-by-file.txt`).

| Group | Skipped | Why | Covered in this phase? |
|---|---:|---|---|
| Pembelian DB suites (fence 5, db 4, financial 4, cross-module 6, migration 1, reconciliation 1) | 21 | Need `PURCHASE_DB_TESTS=1` and the fixture accounts | Yes: all 21 ran and passed in the separate runs above |
| KOSIPA (member, loan, savings, foundation, masters, documents, payroll, reports and others) | 138 | Need `KOSIPA_FA01=1` and the KOSIPA local stack with the PHP 5.6 image | No, unrelated to Pembelian |
| Public savings / secure link (`public-savings-*`, `pss-production-db`) | 40 | Need their own disposable databases | No, unrelated |
| POS, inventory, product, sales export, privileges (`pos-checkout-db` 14, `inventory-db` 13, `pos-staging-*` 6, others) | 38 | Need their own fixtures or `POS_STAGING_DB_TEST=1` | No, unrelated; Pembelian runs the real POS, return, inventory and product adapters in its own cross-module suite |
| Auth store 11, cross-DB outbox 11, warehouse 8, TOKO writer contract 5, console store 3, e2e isolation 1 | 39 | Need their own disposable databases | No, unrelated |

Before this feature the web suite had 255 skips. The 255 non-Pembelian skips are the same count today. No test was disabled to pass.

Two test files outside Pembelian changed in this branch, both during the handover:

- `auth-route-guard-scan.test.mjs` now also forbids importing the purchase write client outside its two handlers, and accepts `DATABASE_URL_PURCHASE_WRITE` only in `prisma-purchase-write.ts` (stricter). Its "GET routes must not write" pattern now ignores `PDFDocument.create(`, which builds a PDF in memory (one narrow exemption, needed by the purchase PDF route).
- `public-savings-isolation.test.mjs` passes the new third argument of `deployedNavigation` (the Pembelian flag). The assertions are unchanged. One assertion was replaced because the rule it encoded changed: "paid documents offer no further return" became the D-04 flow, which returns a paid document and checks the supplier credit.

## Not run

- Any test against production or a fresh production snapshot.
- Hardware (scanner, printers).
- The 255 non-Pembelian database tests, which belong to other modules' environments.
