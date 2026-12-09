# Verification, acceptance criteria and requirement traceability

## Current audit verification (executed)

| Check | Actual result | Evidence / limitation |
|---|---|---|
| Git baseline | master-dev at 8c7fc4cf; ahead two; original untracked work preserved | Final scope/status recheck below; no staging/commit/push |
| Deployed/local parity | 43 compared files, 42 equal, one Reports_model drift | evidence/source-manifest.json; supports source inspection, not authenticated UI |
| Live schema | 24 SHOW CREATE definitions; two missing-table 1146 results documented; InnoDB; no target triggers visible | evidence/production-schema.sql; proc_stock_opname body unverified |
| Live integrity checks | Aggregate findings and no-match predicates recorded, bounded read-only | evidence/readonly-results.json and runtime-results.json; not per-record causal diagnosis |
| HTTP Purchase | HTTP 200 with Refresh to logout and empty unauthenticated body | No authenticated browser inspection; browser access host unavailable |
| Related unit/use-case baseline | 20 tests passed, 0 failed, 0 skipped | evidence/baseline-tests.log; not tests of a new Purchase module |
| Legacy calculation reproduction | Extracted deployed final_total yields 990 for 1000/10%; literal cross-month date predicate rejects valid date | evidence/reproduction.mjs / reproduction.log; synthetic stubs, not full browser/PHP request |
| DB/browser/performance rehearsal | Not run | Docker daemon unavailable; no schema/grant/concurrency or rendered acceptance claimed |

Baseline command actually executed from repository root:

```sh
node --experimental-strip-types --test packages/domain/tests/money.test.mjs packages/domain/tests/inventory-stock-opname.test.mjs packages/domain/tests/sales-return.test.mjs packages/application/tests/inventory-management.test.mjs packages/application/tests/sales-returns.test.mjs packages/application/tests/warehouse-stock-contracts.test.mjs
```

No full build/lint/application regression was needed for documentation-only changes, and no such result is claimed. Future tests below are acceptance specifications, all **NOT RUN for the proposed module**.

## Requirements → evidence → design → task → test → acceptance

Every row's EARS statement in requirements.md is its acceptance criterion. “Pass” requires the named test family to verify persisted state and forbidden side effects, not merely an HTTP success or a rendered button. Business decisions remain gates even where a test can be specified now.

| Requirement | Legacy/current evidence | Business rule/control | Design | Implementation task | Test / acceptance family |
|---|---|---|---|---|---|
| REQ-001 (P1) | Purchase_model::_get_datatables_query; F-09 | Retain history; correct date/count defects | Reads | TASK-004 | T-READ: EARS statement satisfied and all cases below pass |
| REQ-002 (P1) | Purchase::add_ajax; F-03/F-04 | Preserve supplier/date/reference/terms/kind | Commands | TASK-005 | T-CREATE: EARS statement satisfied and all cases below pass |
| REQ-003 (P0) | Purchase_model::verify_save_and_update; Pos_model::update_items_quantity | BR-001 | Lifecycle | TASK-006 | T-STOCK: EARS statement satisfied and all cases below pass |
| REQ-004 (P0) | F-03/F-05; current POS transaction | BR-002 | Transactions | TASK-006 | T-FAIL: EARS statement satisfied and all cases below pass |
| REQ-005 (P0) | F-04; no legacy command key | Persist key and result in same DB transaction | Idempotency | TASK-005 | T-IDEM: EARS statement satisfied and all cases below pass |
| REQ-006 (P0) | F-10/F-12; A-01 through A-08 | BR-005 | Corrections | TASK-007 | T-EDIT: EARS statement satisfied and all cases below pass |
| REQ-007 (P0) | F-11; destructive legacy delete | Proposed business change D-04 | Corrections | TASK-007 | T-REV: EARS statement satisfied and all cases below pass |
| REQ-008 (P0) | F-12; A-08; Purchase_returns_model | BR-004 | Returns and payments | TASK-008 | T-RETURN: EARS statement satisfied and all cases below pass |
| REQ-009 (P0) | F-14; update_purchase_payment_status; custom_helper | BR-004 | Returns and payments | TASK-008 | T-PAY: EARS statement satisfied and all cases below pass |
| REQ-010 (P1) | Purchase lookup/save_supplier; ProductCatalog | SKU search is an explicit enhancement | Reads | TASK-004 | T-LOOKUP: EARS statement satisfied and all cases below pass |
| REQ-011 (P0) | F-07/F-08; Received master updates; domain money | BR-003/BR-006/BR-007 | Calculations | TASK-003 | T-MONEY: EARS statement satisfied and all cases below pass |
| REQ-012 (P1) | Existing console/sales/pos components | No mandatory approval or narrow multi-line drawer | UI | TASK-010 | T-UI: EARS statement satisfied and all cases below pass |
| REQ-013 (P1) | F-13/F-15; Reports_model; print views | Optional aggregate export only after permission and limits | Reads | TASK-011 | T-REPORT: EARS statement satisfied and all cases below pass |
| REQ-014 (P0) | A-01 through A-08; mutable legacy source | Never invent historical stock-before or zero cost | Historical compatibility | TASK-009 | T-HIST: EARS statement satisfied and all cases below pass |
| REQ-015 (P1) | Purchase::konsinyasi; model consignment branches | D-05; not ordinary purchase accounting by assumption | Returns and payments | TASK-008 | T-CONSIGN: EARS statement satisfied and all cases below pass |
| REQ-016 (P0) | F-16; database.md | Company is stock scope; D-02 | Scope | TASK-004 | T-SCOPE: EARS statement satisfied and all cases below pass |
| BR-001 (P0) | Header-based Received formula | Preserved statuses; no approval/partial receiving | Lifecycle | TASK-006 | T-STOCK: EARS statement satisfied and all cases below pass |
| BR-002 (P0) | Pos_model:1033–1118; stock-writer contract | Avoid duplicate balance/ledger | Transactions | TASK-006 | T-STOCK: EARS statement satisfied and all cases below pass |
| BR-003 (P0) | Received master update; deployed HPP/report formula | D-03 | Calculations | TASK-003 | T-MONEY: EARS statement satisfied and all cases below pass |
| BR-004 (P0) | F-12/F-14; legacy grand_total mutation | D-03/D-05 | Returns and payments | TASK-008 | T-RETURN: EARS statement satisfied and all cases below pass |
| BR-005 (P0) | F-10; pack/expiry fields | No unique purchase/product restriction on future lines | Calculations | TASK-003 | T-LINES: EARS statement satisfied and all cases below pass |
| BR-006 (P0) | purchase.php::final_total | D-03 approval before financial implementation | Calculations | TASK-003 | T-MONEY: EARS statement satisfied and all cases below pass |
| BR-007 (P0) | Purchase_model:497–508 | Explicit correction to unsafe legacy side effect | Calculations | TASK-006 | T-PRICE: EARS statement satisfied and all cases below pass |
| BR-008 (P0) | Pos_model year>=2025; opening entries | Historical period policy D-06 | Transactions | TASK-006 | T-HIST: EARS statement satisfied and all cases below pass |
| VAL-001 (P0) | INT DDL; A-04/A-08 | Fractional base quantities unsupported | Calculations | TASK-003 | T-VAL: EARS statement satisfied and all cases below pass |
| VAL-002 (P0) | DOUBLE legacy; toMinorUnits; F-07/F-08 | Free goods policy explicit; no null→zero coercion | Calculations | TASK-003 | T-VAL: EARS statement satisfied and all cases below pass |
| VAL-003 (P0) | F-01; A-01/A-02 | Historical missing master allowed for read only | Transactions | TASK-005 | T-SEC: EARS statement satisfied and all cases below pass |
| VAL-004 (P1) | Legacy column sizes; existing readJson/parsers | 200 lines and 256 KiB command proposal; confirm operational limits | Contracts | TASK-004 | T-VAL: EARS statement satisfied and all cases below pass |
| SEC-001 (P0) | F-01; auth guard and POS identity lock | No permission inherited merely from menu visibility | Authorization | TASK-002 | T-SEC: EARS statement satisfied and all cases below pass |
| SEC-002 (P0) | F-01; auth context; zero observed mismatch is not authorization | Admin changes active company through existing authorized flow | Scope | TASK-002 | T-SCOPE: EARS statement satisfied and all cases below pass |
| SEC-003 (P0) | auth/http.ts::guard | No new authentication system | Authorization | TASK-002 | T-SEC: EARS statement satisfied and all cases below pass |
| SEC-004 (P0) | F-02; deployment-guard.ts | No runtime ALTER or credentials in output | Authorization | TASK-005 | T-SEC: EARS statement satisfied and all cases below pass |
| SEC-005 (P0) | Supplier data fields; current code-only errors | View-price policy D-07 | Authorization | TASK-011 | T-SEC: EARS statement satisfied and all cases below pass |
| NFR-001 (P2) | EXPLAIN and performance.md | Targets proposed, not achieved | Reads | TASK-012 | T-PERF: EARS statement satisfied and all cases below pass |
| NFR-002 (P0) | F-05/F-06; modern adapters | Fence legacy before stock writes | Transactions | TASK-006 | T-CON: EARS statement satisfied and all cases below pass |
| NFR-003 (P0) | F-04; current return retry pattern | No distributed transaction claim | Idempotency | TASK-005 | T-IDEM: EARS statement satisfied and all cases below pass |
| OBS-001 (P0) | Legacy mutable timestamps; no unified ledger | Before/after stock only if locked and trustworthy | Audit | TASK-005 | T-AUDIT: EARS statement satisfied and all cases below pass |
| OBS-002 (P1) | Existing services.deps.log | Failed rollback leaves no committed movement event | Audit | TASK-012 | T-OBS: EARS statement satisfied and all cases below pass |
| MIG-001 (P0) | production-schema.sql; missing FKs/indexes | No production migration in audit | Migration | TASK-013 | T-MIG: EARS statement satisfied and all cases below pass |
| MIG-002 (P0) | database writer map; DATA_OWNERSHIP | D-01 is release-critical | Ownership | TASK-001 | T-FENCE: EARS statement satisfied and all cases below pass |
| MIG-003 (P0) | A-01 through A-08 | Separate authorized remediation project | Historical compatibility | TASK-009 | T-HIST: EARS statement satisfied and all cases below pass |
| MIG-004 (P0) | Shared database dependencies | Release requires explicit authorization | Migration | TASK-014 | T-RELEASE: EARS statement satisfied and all cases below pass |

## Mandatory stock matrix — T-STOCK

Shared preconditions: isolated schema equivalent to live DDL; synthetic active company/product/supplier, no SO lock or financial ambiguity, reconciled starting cache and exact five-source baseline, authorized operator, approved rules, technical legacy fence. Every successful command has one committed key/result and one revision/event per operation; failures have no new source/cache/payment/event. New receipts must not add db_stockentry on top of purchase source. Compare source recompute, cache and unique products projection after every case.

| ID | Initial stock and source | Action | Expected persisted result / pass criterion |
|---|---|---|---|
| T-STOCK-01 | 100, existing baseline reconciled | Receive 25 | Cache 125; one Received purchase contribution +25; matching lines/event/result; no extra opening movement |
| T-STOCK-02 | 100 | Inject mandatory failure before completion | Cache 100, no new header/detail/payment/price/projection/event/key committed |
| T-STOCK-03 | 100 | Same key/receipt 25 submitted twice | Cache 125, one receipt/payment/event; identical replay result; conflicting body 409 and no changes |
| T-STOCK-04 | 100 | Concurrent distinct purchases 25 and 15 | Cache 140; two source contributions and complete commands; no lost update |
| T-STOCK-05 | 100 | Concurrent receive 25 and actual POS sale 10 | Cache 115; purchase +25 and Final sale −10; POS totals/register behavior unchanged |
| T-STOCK-06 | 125 includes original receipt 25 | Approved cancel/reverse 25 | Cache 100; original receipt retained, one linked supplier-return compensation −25, version/event linkage, replay no extra reversal |
| T-STOCK-07 | 125 includes receipt 25 | Correct original receipt qty 25→30 | Cache 130; effective Received source 30, event delta +5 and immutable original snapshot; no second +30 |
| T-STOCK-08 | 100 | Qty negative, zero, fractional base units, invalid factor or overflow | Rejected; cache/source/master/financial rows all unchanged |
| T-STOCK-09 | Company A item 100; B item 40 | Receive 25 into authorized B only; also spoof A/B IDs and unsupported warehouse | B becomes 65, A remains 100; spoofed/warehouse requests rejected; no false per-warehouse ledger |
| T-STOCK-10 | 100 | Save Pending/Ordered qty 25, then receive once | First saves leave 100/no master price change, receipt becomes125 once; no approval stage required |

Cancellation/correction cases are conditional on D-04 approval. If the approved operational rule restricts a case, pass means explicit rejection and zero mutation; the alternative rule and fixture must be recorded before release, not silently skipped.

## Additional acceptance families

| Test ID | Preconditions and reproducible steps | Expected DB state / application behavior / pass criterion |
|---|---|---|
| T-READ | Synthetic cross-month/year boundary headers, suppliers, two payments per purchase, Reguler/Konsinyasi, sparse history. Fetch several pages/filter/reset/sort and compare same-snapshot aggregate | Whole-date inclusion correct, stable no duplicate/missing rows, count/summary same scope, no supplier inner-join disappearance or header sum fan-out; invalid sort/page rejected |
| T-CREATE | Authorized operator and active related masters; save 2 valid lines nonreceived, direct Receive and later Receive | Required legacy fields explicit, code unique/correct period, nonempty lines, server totals, stored state and posting event agree; empty lines rejected; no partial header |
| T-LOOKUP | Same barcode in different companies; exact unit/pack barcode, SKU and long names; quote and wildcard input; ambiguous duplicates | Scoped bounded list, exact pack conversion visible, no legacy recompute/write, no query shape injection, no cost/contact disclosure outside policy |
| T-LINES | Re-add same product with identical attributes then different price/pack/tax/discount/expiry/selling intent | Identical merge only; different lines preserved; header totals recomputed once, purchase_price retained, no replace-row data loss; lock once per product |
| T-MONEY | Approved fixture ledger covers fixed/% discounts, inclusive/exclusive/zero tax, header charges, two-decimal prices, Rupiah ceiling, return netting and cost snapshots | Exact integer sen; discount once; approved tax bases and rounding/sign match fields; 1000/10% yields900; historical stored totals untouched; no FIFO/average invention |
| T-VAL | NaN/Infinity/exponent strings, unsafe sen/INT overflow, zero/negative factor, invalid dates/refs, extra company/actor/total fields and body/line limit | Field-specific errors and no command writes; free-goods zero distinct from missing/null under approved rule; parser cannot mass assign authoritative fields |
| T-FAIL | Inject failure separately at header, detail insertion, stock delta, products projection, master update, payment, supplier cache and audit/result insertion; disconnect before commit | Entire transaction rolls back including previous per-line effects, no success marker; input retained; for existing document old version/state remains exactly intact |
| T-IDEM | 2/10 concurrent same keys, changed qty/date/payment/price/actor, lost response after commit, crash/restart and auth revocation | One committed effect/key per accepted command, conflicting payload rejected, current authorization rechecked; same key recovers saved result after restart; no duplicate financial effect |
| T-CON | Parallel purchases/sale/sales return/opname/adjustment/correction and supplier payments using actual adapter SQL; force deadlock/timeout | Final cache equals exact sources and accepted deltas, consistent lock order, bounded whole-tx retries, no double payment/over-return/negative reversal; exhausted retries cleanly fail |
| T-SO | Product status_so=1; attempt receive/edit/reversal while SO count/approve active | Purchase fails ITEM_LOCKED, never clears status_so, no source/master/cache/audit change; after approved release of lock command may retry with same key |
| T-EDIT | Two users read same version, one corrects receipt 25→30, second submits stale25→40; include removed/changed product and returned line | First delta+5 only; second409 no mutation, form retained for comparison. Removed old item effects included under lock; quantity cannot fall below returned quantity |
| T-REV | Original receipt 25 already sold leaving stock 10; paid/partial-return cases; valid unencumbered case and duplicate cancel | Insufficient stock or unsupported settlement rejects, leaves source/due untouched. Approved valid reversal uses linked compensation, immutable reason/reference and one effect; no DELETE |
| T-RETURN | Receipt25, return 10 then edit to 12 and retry; attempt further 14; two attribute lines same item; historic49 over-return group | Return delta −10 then −2, remaining 13; further 14 rejected. Correct original-line attribution retained; original/net money not subtracted twice; historical anomaly blocked/warned |
| T-PAY | Due1000, payments400 then600; replay600, overpayment and reversal; simultaneous same supplier different purchases | Paid/status/payable reflect1000 once; cache projection correct; replay no duplicate; overpayment rejected until explicit policy; approved reversal preserves source evidence and recalculates status without forcing state |
| T-CONSIGN | Finance-approved Reguler/Konsinyasi sold/returned/unpaid/settled scenarios; repeat return/payment operations | Kind-specific stock, return and settlement exactly match signed fixtures, no ordinary credit assumption or omitted valid legacy path; unresolved policy keeps writes off |
| T-PRICE | Receipt with/without sellingPriceUpdate, item-edit denied, SO locked, backdated receipt and later cost event | Only explicit authorized updates; old/new price effects audited; unauthorized/chronologically ambiguous updates rejected or omitted according to approved policy; no silent selling price overwrite |
| T-SCOPE | BranchA user/admin active in A references B header/supplier/product/payment/return/key/PDF/export; switch company through authorized session flow | Every direct read/write/replay constrained; no B data under A, no spoofed query/body company; only authorized active-company operation succeeds |
| T-SEC | Matrix of no-session, expired/revoked role, wrong action slug, CSRF/origin/JSON failures, SQL-shaped input, least-privilege account | Fail closed before side effects; AND permission checks correct; no sensitive fields/error leaks; SQL values bound; no DDL/wide write or unauthorized column access |
| T-AUDIT | Accepted receive/edit/return/cancel/payment and rejected/failure paths; attempt event/command UPDATE/DELETE under writer account | Successful state has matching actor/company/revision/source/delta/key/event; immutable before/after snapshots; failed movement no success event; writer cannot alter/delete evidence |
| T-REPORT | One header with multiple lines/payments/returns; legacy net totals; deployed report source versus local QRIS drift | Purchase amount counted once, stored history preserved, old/new report reconciled, no unrelated profit changes; payment history and due visible only to permitted roles |
| T-PRINT | Approved synthetic long invoice/RR/surat-jalan/consignment content, missing master, restricted prices, multi-page | Correct scoped amounts/labels/references, readable pagination/no clipped totals, safe PDF route/filename and price redaction. Browser PDF validation separate from physical printer acceptance |
| T-HIST | Fixtures for every A-01–A-08 anomaly plus pre2025/opening entries and missing metadata; run dry reconciliation | Warnings/nulls distinct from zero, history accessible, no automatic adoption/repair/reprice; mutation blocked where ambiguous, exact five-source cutoff preserved, dry-run zero writes |
| T-FENCE | All inventoried old HTTP/DB/job/routine/import/read-like paths attempted against fenced scope on staging | No uncoordinated stock mutation succeeds; modern accepted commands preserve old-reader recompute; other scope behavior intentionally documented. A single surviving hidden writer fails the gate |
| T-MIG | Exact DDL restore, candidate schema/index/grants, pre-existing equivalent indexes, duplicate-code fixture and rollback before/after use | Compatible old reads; duplicate constraint safe or migration stops; correct privilege failures/JSON validation; rollback retains financial evidence after use; measured locks/storage within accepted window |
| T-PERF | Volume/skew-equivalent staging, scenarios and request counts from performance.md; compare baseline/candidate indexes/batches | Report p50/p95/p99/query/rows/locks/retries/error rate and write overhead; meet approved latency/budget with same results; no undocumented trade-off or invented speed-up |
| T-OBS | Success/replay/conflict/rollback/deadlock/SO/unavailable flows; inspect logs/metrics | Distinct code-only outcomes and durations; no bodies, credentials or supplier contacts; committed event IDs correlate source changes; alerts/stop rules actionable |
| T-UI | Authorized isolated runtime; all screens at 390/768/1280/1440, keyboard, scanner-as-keyboard, long content, zoom 200%, error/empty/loading/stale/uncertain states | No page overflow/clipped action, reachable focus/labels and error links, no accidental Enter submit, input/key retained, same-key outcome recovery, visible source/posting warnings and permission-consistent actions |
| T-RELEASE | Current target/flags/grants/backup restore and all P0 tests pass; rehearse freeze→migration→canary→stop/drain→read-only rollback | Source/cache/products/payable/report invariants hold, technical fence retained, no old-stock snapshot overwrites later sales, recovery evidence/RPO/RTO approved; explicit production authorization required |

For each test execution retain target/version/fixture manifest, input key/version, expected and actual source/cache/payment/event diff, pass/fail, skipped reasons and command output. Use synthetic identities and no production mutation for failure/concurrency tests.

## Regression and acceptance gates

Unit: exact quantity/money/conversion/discount/tax/lifecycle/permission policies. Integration: real MariaDB header/detail/source/cache/projection/payment/audit transactions, rollback and replay. Concurrency: actual competing POS/return/opname statements and fenced PHP paths, not fake isolated counters. E2E: complete entry→Receive→detail/history→stock and payment/return/cancel where policy permits. Regression: checkout/register, sales returns, inventory adjustments/opname, product pricing, legacy purchase history/reports, mobile products projection and shared-reader compatibility. Warehouse transfer screens remain synthetic; there is no live transfer acceptance to claim.

G0 spec review: all requested topics/evidence/decisions mapped. G1 decision closure: D-01–D-08 as required for each workstream. G2 isolated DB/security/atomicity/concurrency and migrations pass. G3 rendered staging operational UAT plus report/print/performance acceptance. G4 explicit release authorization with technical writer fence/backup/reconciliation baseline. G5 post-activation reader/monitoring verification. A skipped P0 test or open all-writer fence prevents G2/G4, even if UI/build tests pass.

## Documentation validation

Request-phase coverage and remaining evidence limits:

| Requested phase | Deliverable / evidence | Audit coverage and outstanding verification |
|---|---|---|
| 1 Repository/environment | current-state.md; Git, source and deployment-guard inspection | Covered; current remote Next.js runtime/grants explicitly unverified |
| 2 Legacy end-to-end | legacy-audit.md; complete controller endpoint inventory and deployed source hashes | Source/data lifecycle covered; authenticated browser interaction not exercised |
| 3 Database/inventory | database.md; 24 live DDLs, formula/writer map, aggregate findings | Covered at inspected schema/source scope; routine body/external writers/all-stock baseline unresolved with T-FENCE/T-HIST plan |
| 4 Performance/reliability/security | findings.md, performance.md, design.md | Source defects and safe EXPLAIN covered; no staging latency/concurrency/recovery measurement yet |
| 5 Parity/gaps | legacy-audit.md feature matrix | Targets classified with evidence basis; optional/unverified features not silently added |
| 6 Architecture/lifecycle/cost | design.md, requirements.md | Proposed with explicit financial/ownership decision gates |
| 7 UI/UX | ui-ux.md, navigation and screen/state specifications | Structured screens supplied; rendered acceptance remains T-UI/T-PRINT |
| 8 Coexistence/migration | migration-release.md, decisions.md | Additive DDL/index/grant, no-backfill, fence/reconciliation/rollback plan supplied; not applied |
| 9 Testing/quality | This document and tasks.md | All mandatory stock examples plus failure/security/concurrency/regression/performance cases specified; proposed module tests not run |
| 10 Specifications/plan | README mapping, 42 requirements, 15 tasks across WS-01–WS-08 | Traceability validated across every identifier family; implementation remains future work |
| 11 Decision principles | decisions.md, source/measurement labels throughout | Ordinary technical choices proposed; material financial/ownership alternatives explicit |
| 12 Completion/report | README/readiness and final review report | Audit package delivered with evidence gaps plainly identified; no unsupported full production-readiness claim |

Run the skill validator and a stricter audit across all identifier families, not only REQ-*:

```sh
bash .agents/skills/brownfield-spec-engineer/scripts/validate-spec-coverage.sh docs/superpowers/specs/pos-purchase-management
python3 docs/superpowers/specs/pos-purchase-management/evidence/validate-docs.py
node docs/superpowers/specs/pos-purchase-management/evidence/reproduction.mjs
```

The reproduction script requires the ignored local legacy source; matching SHA-256 is verified before relying on it. This is not a portable copy of deployed application code or a new module test suite. Local links, all 42 requirement IDs and evidence hashes are validated separately. Document validation proves coverage/link consistency only, not implementation correctness.
