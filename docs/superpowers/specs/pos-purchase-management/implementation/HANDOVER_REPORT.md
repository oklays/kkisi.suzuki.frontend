# Codex → Claude handover

Recorded 9 December 2026 WIB. This file records the recovered state at handover and what Claude changed afterwards. [PROGRESS.md](PROGRESS.md) remains the task tracker, and [RELEASE_READINESS.md](RELEASE_READINESS.md) remains the gate register.

## Recovered baseline

| Item | State at handover |
|---|---|
| Worktree | `kkisi.suzuki.web-worktrees/pos-purchase-management`, branch `feat/pos-purchase-management` |
| HEAD | `8c7fc4cf`, the same commit as `master-dev`. Codex created no commits. All implementation work is uncommitted. |
| Tracked files modified | 12: console layout, breadcrumb, icons, navigation, capabilities, `SessionControls.tsx`, `console-sidebar.test.mjs`, ESLint config, two package export maps, `.env.example`, `next-env.d.ts` |
| Untracked implementation | Domain `purchase/` (4 files), application `purchase/` (2), web infrastructure (10), routes (10 API routes; 12 page and layout files making 8 pages), components (13 files), DB artifacts (9), tests (10), reconciliation script, implementation docs and screenshots |
| Parent checkout | `master-dev` holds only the audit specification copy plus earlier unrelated untracked work (savings XLSX, `docs/audits/simpanan-wajib-2026/`, `members.md`, `outputs/`). Nothing there was changed. |
| Isolated databases | Docker container `kkisi-purchase-fixture` (MariaDB 11.4.13, loopback port 3338) with `kkisi_purchase_staging`, `kkisi_purchase_reconcile`, `kkisi_purchase_reconcile_staging_copy` and a separate auth schema. Container `kkisi-purchase-staging-snapshot` holds the offline volume copy. The original `kkisi-staging` container remains stopped. Private env files are in a mode-restricted temporary directory outside the repository. |

## Codex session recovery

The parent Codex session started 14:17 WIB, launched three sub-agents at 15:05 WIB and stopped at 15:33 WIB with `usage_limit_exceeded`. The sub-agents covered UI and browser work, detail actions, and the migration and reconciliation work. Another Codex session from the same hour concerns a different repository and is unrelated.

The final parent commands ran full lint, typecheck, test and build in the feature worktree (`.local/purchase-verification/final-*.log`). The exit codes were `lint=0 typecheck=0 tests=1 build=0`. Its last four commands were reading the five failing web tests when the session ended. This was the interruption point: the failures had been seen but not diagnosed or fixed.

| Failing test | Cause found by Claude |
|---|---|
| `auth-route-guard-scan` 42, CSRF and no GET writes | The GET documents route imports `documents.ts`, whose `PDFDocument.create(` matched the scanner's write-verb pattern. It is an in-memory PDF constructor, not a persistence write. |
| `auth-route-guard-scan` 43, page guard first | Five purchase pages delegated to components that call the guard, so the guard call was not in the page itself. |
| `auth-route-guard-scan` 47, write DSN privacy | `prisma-purchase-write.ts` reads other writer DSN names to reject shared accounts, and it was not in the dedicated-client allowlist. |
| `cashier-dashboard` 102 and `console-shell` 163 | Codex moved the console shell from `console/layout.tsx` into a shared `ConsolePageFrame`. The tests pin the flag→guard order and the cashier filter in that layout. |

## Initial verification by Claude

| Check | Result |
|---|---|
| Domain purchase tests | 12 passed, 0 failed |
| Web purchase tests without database | 14 passed, 0 failed, 3 skipped (database-gated) |
| `purchase-db.test.mjs` on the isolated fixture | 1 passed: concurrent replay, key conflict, correction, stale version, return bound, eight injected failure stages, concurrent purchases, cancellation, split payment, and concurrent real POS checkout, all compared with an independent five-source SQL calculation |
| `purchase-migration.test.mjs` | 1 passed |
| `purchase-reconciliation.test.mjs` | 2 passed |
| Last full Codex run | Domain 448, application 250, mobile 57 passed; web 610 passed, 5 failed, 258 skipped |

## Review findings at handover

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| H-01 | P1 | Five security and console scan tests regressed (above) | Fixed in checkpoint C1 |
| H-02 | P1 | `postStock` rejects any change whose result is negative, including a positive receipt into an item that legacy writers had already driven negative. Design step 6 guards only negative deltas. | Fixed in checkpoint C1 with a database test |
| H-03 | P1 | No module release flag. Merging would expose the Pembelian menu, pages and APIs on the production database to every role with `purchase_view`. Migration step 3 requires read-only history behind a flag and separate release authorization. | Fixed in checkpoint C1 with `PURCHASE_MODULE_ENABLED` (default off) |
| H-04 | P2 | Receiving an older Ordered document is rejected in full when a newer Received purchase exists for the same item, because master price effects cannot be chronologically safe. This is stricter than "omit the price effect". | Kept as the fail-closed choice. Recorded under D-06. |
| H-05 | Business | Supplier return mirrors legacy: the purchase `grand_total` is netted and `purchase_return_due` is also raised. BR-004 double-netting remains a finance decision. | Gated under D-03/D-04, unchanged |

Field mapping checked against legacy source: `unit_total_cost` holds quantity × purchase price (`Purchase_model.php:1060`), which matches the adapter.

## Checkpoint C1 changes by Claude

| Area | Change | Files |
|---|---|---|
| Scan regressions (H-01) | Restored `console/layout.tsx` and `console-sidebar.test.mjs` to HEAD, so the console shell stays where the cashier and shell tests pin it. `ConsolePageFrame` is now used only by `/purchase`. The five purchase pages call their guard themselves and pass `auth` to the component. The write-verb scan ignores `PDFDocument.create(`. The purchase writer client joined the dedicated-DSN allowlist, and a new rule limits which files may import it. | `src/app/console/layout.tsx`, `src/app/purchase/**/page.tsx`, `PurchaseListPage.tsx`, `PurchaseRelated.tsx`, `tests/auth-route-guard-scan.test.mjs` |
| Negative stock (H-02) | `postStock` rejects only a negative delta that ends below zero. A receipt into a balance that legacy writers drove negative now posts. | `purchase-command-sources.ts` |
| Release flag (H-03) | `PURCHASE_MODULE_ENABLED` must be exactly `true`. When off, navigation hides both Pembelian entries, the purchase layout returns 404, and all ten API handlers return 404 before authentication. | `features/purchase/flags.ts`, `navigation.ts`, console layout/page, `ConsolePageFrame.tsx`, purchase layout, `read-handlers.ts`, `documents.ts`, `command-handlers.ts`, `.env.example` |
| Database tests | Added three cases, all checked against an independent five-source SQL calculation: receipt into negative stock; cancellation refused after a later POS sale consumed the receipt; master price authority, supplier scope, Pending without effect, and chronological price order. Fixture gained items 5 and 6 and a price-editor role. | `tests/purchase-db.test.mjs`, `db/purchase/fixture_command_scenarios.sql` |
| Browser acceptance | Codex's temporary detail-action script moved into the repository, with loopback, isolated-database and explicit-mutation guards and five-source stock checks after every action. | `tests/purchase-actions-browser.mjs` |
| Correction screen | Restyled to the purchase form pattern: labelled fields, keyboard-scrollable table, numeric cells, primary and secondary actions. | `PurchaseRevisionForm.tsx`, `purchase.css` |
| Tests | New flag test; purchase HTTP and history tests enable the flag; public-savings isolation calls the three-argument navigation. | `tests/purchase-module-flag.test.mjs`, `purchase-command-http.test.mjs`, `purchase-history.test.mjs`, `public-savings-isolation.test.mjs` |
| Documents | Traceability, browser acceptance, fixture README, release readiness, progress. | this folder, `db/purchase/README.md` |

## Recovery matrix

Codex status is what Codex recorded in PROGRESS.md. Recovered status is what the code and tests showed when Claude checked them.

| Task | Workstream | Codex status | Actual code | Test evidence | Recovered status | Remaining |
|---|---|---|---|---|---|---|
| TASK-001 | WS-01 | Partial | Evidence only | Stale recompute reproduced in SQL | Partial, matches Codex | Writer fence (D-01, GATE-02), production procedure definition |
| TASK-002 | WS-01 | Implemented, verifying | Capability, navigation, guards | Scan tests failed at handover | Implemented and verified after the H-01 fix and the release flag | Live role inventory |
| TASK-003 | WS-01 | Verified (domain) | `packages/domain/src/purchase` | 12 domain tests pass | Verified, matches Codex | Financial approval D-03 |
| TASK-004 | WS-03 | Implemented, verifying | Read repository and handlers | HTTP and history tests pass | Implemented, matches Codex | Production-volume reads |
| TASK-005 | WS-02 | Verified (isolated) | Command, version, event tables | DB test passes | Verified, matches Codex | None in isolated scope |
| TASK-006 | WS-04 | Verified subset | Command repository and stock posting | DB tests pass | Defect H-02 found and fixed; price and scope cases added | Writer fence, backdating (D-06) |
| TASK-007 | WS-04 | Partial | Correction and full cancellation | DB and browser pass | Partial, matches Codex; consumed-stock case added | Paid or returned reversal (D-04) |
| TASK-008 | WS-04 | Partial | Payment and simple return | DB and browser pass | Partial, matches Codex | Return netting (H-05), consignment (D-05) |
| TASK-009 | WS-02 | Implemented | Warnings, read-only reconciliation | Reconciliation 2/2 | Implemented, matches Codex | Production snapshot review |
| TASK-010 | WS-05 | Verified in browser | 8 pages, 13 component files | Detail-action script was in `/tmp` | Verified with the script in the repository; correction screen restyled | Scanner, printer, 200% zoom, UAT |
| TASK-011 | WS-06 | Partial | Report, PDF variants | Browser report and PDF checks | Partial, matches Codex | Export (D-07), print review |
| TASK-012 | WS-06 | Partial | Bounded queries, indexes | Index rehearsal | Partial, matches Codex | Production-volume and lock targets |
| TASK-013 | WS-08 | Verified (isolated) | Migration, grants, rollback | Migration test 1/1 | Verified, matches Codex | Revalidation at release |
| TASK-014 | WS-08 | Gated | Writer off by default | Config test passes | Gated | Owner release authorization |
| TASK-015 | WS-07 | Run ended with failures | Full gates | 5 web tests failed | Verified for the implemented subset | Cross-adapter concurrency, policy-gated families |

## Attribution

| Work | Author |
|---|---|
| Domain and application purchase packages, command and read repositories, migration and grant SQL, reconciliation script, all purchase pages and components except the correction restyle, the original eight test files, the first browser suite, PROGRESS and evidence documents | Codex |
| Diagnosis and fix of the five failing tests, negative-stock fix, release flag, three DB test cases and fixture rows, flag test, detail-action script in the repository, correction-screen restyle, this report and the C1 document updates | Claude |

## Final verification (Claude, 9 December 2026)

Logs are in `.local/purchase-verification/claude/` in the feature worktree.

| Command | Exit | Result |
|---|---|---|
| `pnpm lint` | 0 | 0 errors, 6 warnings, none in purchase files |
| `pnpm typecheck` | 0 | 0 errors |
| `pnpm test` | 0 | Domain 448, application 250, mobile 57, web 619 passed. 0 failed. 261 skipped because they need a database or browser. |
| `pnpm build` | 0 | The `instrumentation.ts` warning is also in the baseline |
| Purchase DB and migration tests on the fixture | 0 | 5 passed, 0 skipped |
| Reconciliation test | 0 | 2 passed |
| `purchase-browser.mjs` with mutation | 0 | 390, 768, 1280 and 1440 px |
| `purchase-actions-browser.mjs` | 0 | Passed in two runs |

Not run: concurrency against the sales-return and stock-opname adapters (both take the same company lock but were not run against purchase commands), physical scanner and printer, 200% zoom, production-volume performance.

## Git state

Branch `feat/pos-purchase-management` at `8c7fc4cf`. No commits were made by Codex or Claude. Every change is in the working tree. No stash, reset, clean or restore was used. Nothing was pushed, deployed or run against production.

## Open gates

GATE-02 writer fence (D-01) and GATE-04 financial rules (D-03, D-04) are BLOCKED. Consignment commands return `UNSUPPORTED_POLICY` (D-05). Backdated price effects are refused (D-06). Export scope is undecided (D-07). Historical documents without metadata return `HISTORICAL_RECONCILIATION_REQUIRED`. Production activation needs separate owner authorization.
