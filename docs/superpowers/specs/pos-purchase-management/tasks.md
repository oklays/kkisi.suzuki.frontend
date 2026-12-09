# Purchase Management implementation plan

> For later implementation only, after specification review. Use the repository execution workflow and preserve unrelated work. No task below was implemented by this audit. Execution method/delegation is a later explicit choice; this plan does not authorize sub-agents, commits, push, database writes or deployment.

**Goal:** record valid supplier purchases in existing inventory exactly once with traceable financial effects and retained legacy behavior.

**Architecture:** pure domain and application ports/use cases; app-owned parameterized Prisma adapters and existing auth/console; same-DB atomic commercial sources/cache/events. No new service, stock balance or queue.

**Stack:** existing pnpm 10 monorepo, Next/React manifest versions, Prisma 6.12, MariaDB-compatible SQL, Node test runner and Playwright. Follow installed Next.js documentation before writing app code.

## Global constraints and dependencies

Preserve existing uncommitted work. Do not change stock/HPP/financial semantics by inference. Runtime writes need a complete all-writer fence, approved accounting fixtures, target/grant checks and explicit release authorization. Read-only/domain work may proceed independently after spec approval. Historical repairs require a separate record-specific authorization. Proposed test/file paths below are future artifacts, not current commands known to pass.

Dependency sequence: TASK-001/002 → TASK-003/004/009 → TASK-013 → TASK-005 → TASK-006 → TASK-008 → TASK-007 → TASK-010/011/012 → TASK-015 → TASK-014. Read-only UI may follow TASK-004/009 while write work is gated. Each implementation task uses meaningful failing tests, minimal change, focused rerun and review; commit only when separately authorized.

## TASK-001 — Close writer/stock-period evidence before operational implementation

**Workstream:** WS-01 — Foundation and ownership. **Dependencies:** None; owner/operations input for D-01/D-08.

**Files:** Update this spec decisions/writer map; proposed `docs/migration/PURCHASE_WRITER_OWNERSHIP.md`; later reviewed legacy fence patch in `deploy/tokonew.kkisitb2.id/` only if expressly approved.

**Database changes:** No DB mutation; inspect routine definition/grants/jobs/consumer inventory read-only.

**Requirements:** MIG-002.

- [ ] Record actual stock writers and each entry-point fence; include Items search/import/POS/mobile/returns/opname/procedure and modern clients.
- [ ] Choose company/context cutover and lock ownership; retain five-source/opening cutoff; record rollback owner and current runtime flags.
- [ ] Rehearse the fence on isolated staging: every old direct HTTP/DB writer must fail for selected scope while authorized modern transactions and read-only history work.

**Acceptance / completion checkpoint:** T-FENCE and T-CON (verification.md); no application write activation until all writer paths are proven blocked or coordinated.

**Risk:** Hidden external/routine writer; no frontend implementation can close this task.

## TASK-002 — Define purchase authority without a second auth model

**Workstream:** WS-01 — Foundation and authorization. **Dependencies:** TASK-001 evidence sufficient for policy; D-07 for price/print scope.

**Files:** Modify `packages/domain/src/console/capabilities.ts`, `apps/web/src/features/console/navigation.ts`, `components/console/icons.ts`, `components/console/breadcrumb-trail.ts`; create `apps/web/tests/purchase-http.test.mjs`.

**Database changes:** No new RBAC store or automatic grants; any new policy requires separately reviewed grants.

**Requirements:** SEC-001, SEC-002, SEC-003.

- [ ] Write failing table-driven permission/scope tests using actual purchase/return/payment/supplier/item slugs; test guard arrays are OR and multi-permission commands require explicit AND.
- [ ] Map view/create/edit/cancel/return/payment/price/print capabilities; include purchase-only manager in landing policy and hide unavailable routes.
- [ ] Implement/review session/page/API and in-transaction authority matrix; test cross-company IDs, stale role, disabled account, print/replay/lookup disclosure.

**Acceptance / completion checkpoint:** node --experimental-strip-types --test apps/web/tests/purchase-http.test.mjs; expected no unauthorized response bodies or DB calls.

**Risk:** Accidental grant expansion or hidden-only protection; TASK-010 does not close security.

## TASK-003 — Implement exact quantity/money/lifecycle contracts after financial fixture approval

**Workstream:** WS-01 — Foundation and domain. **Dependencies:** D-03/D-06 approved for authoritative financial behavior.

**Files:** Create `packages/domain/src/purchase/{index,calculations,lifecycle,contracts}.ts`, `packages/domain/tests/purchase.test.mjs`; modify domain package export map.

**Database changes:** None; represent integer base units/sen and explicit decimal input.

**Requirements:** REQ-011, BR-003, BR-005, BR-006, VAL-001, VAL-002.

- [ ] Write failing fixtures for 1000 with 10%→900, single discount, inclusive/exclusive tax, rounding, zero/null cost distinction, overflow, pack conversion and all state transitions.
- [ ] Implement pure parser/calculation/lifecycle functions and typed errors, including identical-attribute line identity and per-item delta; do not import framework/DB code.
- [ ] Run focused tests and inspect approved financial examples against legacy field mapping; snapshot old/new report expectations before integration.

**Acceptance / completion checkpoint:** node --experimental-strip-types --test packages/domain/tests/purchase.test.mjs; expected all approved numeric fixtures pass and deployed-defect counterexamples fail in new logic.

**Risk:** Unapproved tax/netting/rounding is a gate; use no invented business policy.

## TASK-004 — Build scoped read repositories and strict HTTP query contracts

**Workstream:** WS-03 — Supplier and product integration. **Dependencies:** TASK-002; contracts from TASK-003; no writer fence needed for pure reads.

**Files:** Create `packages/application/src/purchase/{ports,read,index}.ts`, `apps/web/src/infrastructure/repositories/prisma-purchase-read.repository.ts`, `apps/web/src/infrastructure/purchase/{handlers,errors,services}.ts`, read routes under `app/api/purchase/`; tests `purchase-repository.test.mjs`.

**Database changes:** Use existing tables; lookup indexes depend on measured TASK-012/TASK-013.

**Requirements:** REQ-001, REQ-010, REQ-016, VAL-004.

- [ ] Write failing repository tests for date span, missing supplier/product history, filtered counts and payment join fan-out; bind every SQL value.
- [ ] Implement left-joined history and projected bounded supplier/product lookups; exact barcode/pack/SKU/code and name handling; current company is sole stock scope.
- [ ] Add strict allowlist/limits/errors/no-store response behavior; test unknown keys, malformed dates, large page/offset, SQL wildcard escaping and warehouse spoofing.

**Acceptance / completion checkpoint:** node --experimental-strip-types --test apps/web/tests/purchase-repository.test.mjs apps/web/tests/purchase-http.test.mjs; expected scoped SQL, ≤bounded lookup result and matching summary/count.

**Risk:** No supplier latest-row query, no legacy lookup with hidden writes, no live Warehouse mock fallback.

## TASK-005 — Persist idempotent commands, versions and immutable audit transactionally

**Workstream:** WS-02 — Database and command foundation. **Dependencies:** TASK-002/TASK-003; TASK-013 schema/grant rehearsal for DB integration.

**Files:** Create application `purchase/commands.ts`; `prisma-purchase-command.repository.ts`, `prisma-purchase-write.ts`; `packages/application/tests/purchase.test.mjs`; `apps/web/tests/purchase-db.test.mjs` and `tests/support/purchase-fixture.mjs`.

**Database changes:** Use proposed nx_purchase_document/event/command from migration-release.md; dedicated least-privilege writer.

**Requirements:** REQ-002, REQ-005, VAL-003, SEC-004, NFR-003, OBS-001.

- [ ] Write failure/replay/conflict tests before adapter logic: same key/content/actor, changed content, unauthorized replay, failed audit, commit-response loss, process restart.
- [ ] Implement scoped canonical hash and company→identity→supplier→document→item protocol, explicit required legacy fields, identity-derived code and persisted result at commit.
- [ ] Implement whole-transaction bounded retry and safe errors; inspect privileges and pinned-target/pool flags without exposing credentials.

**Acceptance / completion checkpoint:** Opt-in isolated DB T-IDEM/T-AUDIT/T-SEC; unit fake tests alone cannot close transaction acceptance.

**Risk:** No auth-DB command store, no in-memory-only dedupe, no committed pending marker that strands recovery.

## TASK-006 — Save, receive and update stock/master effects atomically

**Workstream:** WS-04 — Purchase transaction engine. **Dependencies:** TASK-005; TASK-001 fence design; D-02/D-03/D-06 approval.

**Files:** Extend `packages/domain/src/purchase/lifecycle.ts`, application commands, command repository and POST/receive routes; tests `purchase-db.test.mjs` and `packages/application/tests/purchase.test.mjs`.

**Database changes:** Existing purchase/items/payments/items/products/supplier projection plus mandatory metadata in one DB transaction.

**Requirements:** REQ-003, REQ-004, BR-001, BR-002, BR-007, BR-008, NFR-002.

- [ ] Write stock matrix and injected-failure tests before persistence: detail/source/cache/projection/price/payment/audit failures roll back all.
- [ ] Implement nonposting saves; Received source+line statuses and per-item guarded stock deltas; reject status_so=1, missing/cross-company/virtual item, invalid dates or ambiguous products mapping.
- [ ] Implement explicit authorized cost/selling-price/pack/tax/expiry updates and initial payment; compare five-source recompute after commit on fixture.
- [ ] Run same-item purchase+purchase, purchase+sale, purchase+opname and lost-response races using actual competing SQL/lock order.

**Acceptance / completion checkpoint:** T-CREATE/T-STOCK/T-FAIL/T-SO/T-PRICE/T-CON; expected exact source/cache/event/payment state and no orphan commits.

**Risk:** Price chronology and all-writer fence are hard gates; positive cache test without source records is insufficient.

## TASK-007 — Implement versioned purchase amendments and non-destructive cancellation

**Workstream:** WS-04 — Correction and reversal engine. **Dependencies:** TASK-006; D-04 accepted; return/financial primitives from TASK-008.

**Files:** Extend lifecycle, command repository, PATCH/cancel routes and browser correction preview; add edit/reversal cases to purchase DB tests.

**Database changes:** Legacy-compatible correction/return source records and append-only event/command/revision metadata; no DELETE of posted purchase.

**Requirements:** REQ-006, REQ-007.

- [ ] Write stale-version, 25→30 delta, line removal, return-bound, paid-document and insufficient-stock fixtures before implementation.
- [ ] Implement affected old+new item/supplier locking and delta; retain original event snapshots and source references; reject ambiguous historical documents.
- [ ] Implement linked return-based cancellation for approved unencumbered documents; verify second cancel/replay has no extra effect and original history remains.

**Acceptance / completion checkpoint:** T-EDIT/T-REV/T-AUDIT plus five-source/read-report compatibility after each reversal.

**Risk:** Full rollback to old stock snapshot is prohibited; current stock and subsequent legitimate transactions constrain reversal.

## TASK-008 — Preserve approved financial/consignment behavior without double netting

**Workstream:** WS-04 — Supplier return, payment and consignment parity. **Dependencies:** TASK-005/TASK-006; D-03/D-04/D-05 approved.

**Files:** Extend contracts/lifecycle/commands and repositories; create returns/payment/reverse routes; `PurchasePayments.tsx` API DTOs; tests in domain/application/purchase DB suites.

**Database changes:** db_purchasepayments, db_purchasereturn, db_purchaseitemsreturn, db_purchasepaymentsreturn, supplier due/projection and immutable metadata.

**Requirements:** REQ-008, REQ-009, REQ-015, BR-004.

- [ ] Write fixtures for split payment, full settlement, overpayment policy, refund/reversal, partial return, repeated return edit and return quantities across distinct same-item lines.
- [ ] Implement supplier serialization, source-line linkage, current-version guards and compensation; preserve source payments and audited original/net totals.
- [ ] Implement separate Reguler/Konsinyasi rules and return-payment permissions; no new negative payment representation without approved old-reader behavior.
- [ ] Verify supplier payment projection/report aggregates and old PHP readers on staging fixtures after every command/retry.

**Acceptance / completion checkpoint:** T-PAY/T-RETURN/T-CONSIGN/T-REPORT; full module parity cannot be declared with consignment or return settlement omitted.

**Risk:** Historical amounts may already be net; accounting review required; dependent tasks continue without enabling this path.

## TASK-009 — Make history readable and unsafe records explicitly non-writable

**Workstream:** WS-02 — Historical compatibility and reconciliation. **Dependencies:** TASK-004; reviewed snapshot and source evidence.

**Files:** Extend read DTO/repository/detail warning UI; proposed private dry-run reconciliation tool under `apps/web/scripts/purchase-reconcile-readonly.mjs`; no private record data committed.

**Database changes:** No automatic updates/backfill; metadata adoption only after record-specific reconciliation.

**Requirements:** REQ-014, MIG-003.

- [ ] Write history fixtures for each A-01–A-08 population, including missing names/null money, net returns and unmatched status.
- [ ] Implement stored-value warnings and mutation guard; create dry-run candidate diff with evidence watermark and overlap tracking on an isolated restore.
- [ ] Compare exact five-source stock/caches and price/payable chronology; prepare record-specific remediation/inverse/read-verification proposal separately.

**Acceptance / completion checkpoint:** T-HIST; zero production mutations during dry run; output excludes contacts/credentials and never assigns unknown values to zero.

**Risk:** Source defects do not prove historical cause; no name-based automatic product remapping.

## TASK-010 — Build operational Purchase screens on existing design system

**Workstream:** WS-05 — Frontend and UI/UX. **Dependencies:** TASK-002/TASK-004/TASK-009 for history; TASK-006/TASK-007/TASK-008 for write actions.

**Files:** Create `components/purchase/{PurchaseScreen,PurchaseForm,PurchaseDetail,PurchasePayments}.tsx`, `purchase.css`, all `/purchase` pages, `apps/web/tests/purchase-browser.mjs`; extend existing registry/breadcrumb mappings only.

**Database changes:** None; browser does not write directly to DB or manage authoritative totals.

**Requirements:** REQ-012.

- [ ] Use ui-ux.md structured screens; build list/filter/history/read states before gated entry and correction actions.
- [ ] Implement scanner/keyboard lookup, exact input/preview, attribute-aware duplicate handling, field/error-summary focus, dirty form and version conflict comparison.
- [ ] Implement persisted command-key recovery, processing/error/uncertain states and backend allowedActions; ensure price-redacted payloads stay redacted in UI.
- [ ] Render at 390/768/1280/1440, keyboard/200% zoom/long-content/empty/error states and review supplier return/payment/cancel confirmations.

**Acceptance / completion checkpoint:** T-UI plus purchase-browser.mjs against authorized isolated staging; no frontend completion before transaction engine acceptance.

**Risk:** Browser surface/runtime availability required; synthetic screenshots do not prove physical scanner or printer behavior.

## TASK-011 — Deliver scoped print/report parity and verify all information surfaces

**Workstream:** WS-06 — Security and reporting hardening. **Dependencies:** TASK-002/TASK-004/TASK-008; D-07 policy.

**Files:** Create purchase document/report routes and renderer adapter using installed PDF-lib or established print pipeline; update tests `purchase-http.test.mjs`, `purchase-repository.test.mjs`, browser print checks.

**Database changes:** No schema beyond selected measured indexes; reports read existing sources/metadata.

**Requirements:** REQ-013, SEC-005.

- [ ] Review each deployed invoice/RR/surat-jalan/consignment view field; implement corresponding document contracts and safe filenames without broken /pdf assumptions.
- [ ] Fix report one-header aggregation, reconcile supplier projection and historical net totals; preserve known deployed/local QRIS difference outside this change.
- [ ] Test direct calls and redaction on lookups, replay snapshots, PDF, report/export; keep optional aggregate CSV off until export policy accepted.

**Acceptance / completion checkpoint:** T-PRINT/T-REPORT/T-SEC; no duplicate report header sums and no forbidden price/contact payload.

**Risk:** Do not silently implement unrelated profit-report changes or assume view grants aggregate export.

## TASK-012 — Measure and harden actual query/lock performance

**Workstream:** WS-06 — Performance and observability. **Dependencies:** TASK-004/TASK-005/TASK-006; authorized volume-equivalent staging.

**Files:** Instrument purchase services/repositories with existing code-only logging; proposed benchmark `apps/web/tests/purchase-performance.mjs`; migration index candidates from TASK-013.

**Database changes:** Only indexes proven useful in before/after tests; no production load diagnostic.

**Requirements:** NFR-001, OBS-002.

- [ ] Run performance.md warm/cold baseline at agreed volume/skew and concurrency; record query count, rows examined, p95/p99 and lock time.
- [ ] Compare candidate indexes/batching and supplier aggregation; retain only measured improvements and document insert/update overhead and deadlock trade-offs.
- [ ] Implement committed/replay/conflict/rollback/retry/reconciliation metrics and verify no raw body/PII/credentials in logs.

**Acceptance / completion checkpoint:** T-PERF/T-OBS with accepted measured thresholds and preserved business results.

**Risk:** Single EXPLAIN/production observation timing is not a measured speed-up or API SLO.

## TASK-013 — Rehearse metadata/index migration and minimum grants

**Workstream:** WS-08 — Schema and staging readiness. **Dependencies:** TASK-001 ownership plan; TASK-003 field policy; current exact-DDL restore.

**Files:** Create `apps/web/db/purchase/001_purchase_metadata.sql`, `002_purchase_indexes.sql`, private operator grant/runbook proposal and isolated fixture schema; update migration-release.md with actual rehearsal evidence.

**Database changes:** Review-only DDL in migration-release.md; no historical FK/type/encoding/backfill migration.

**Requirements:** MIG-001.

- [ ] Restore verified snapshot into named isolated schema and attest target; test proposed tables/constraints/JSON/immutability grants and legacy read compatibility.
- [ ] Measure index creation wall time/space/metadata locks; rerun duplicate check and parallel identity numbering; confirm exact inverse ownership.
- [ ] Test rollback before first command and application rollback after committed commands while retaining keys/events/source; reject unauthorized table/column/DDL access.

**Acceptance / completion checkpoint:** T-MIG/T-RELEASE, executed only on explicit isolated staging target; retain exact DDL/grant/results manifest.

**Risk:** DDL can implicitly commit and block readers; production execution requires separate reviewed authorization.

## TASK-014 — Release only after acceptance and operational authorization

**Workstream:** WS-08 — Controlled release and recovery. **Dependencies:** TASK-001 through TASK-013 plus TASK-015; all P0 decisions closed.

**Files:** Update approved deployment manifest/env example/operation runbook for dedicated purchase writer and flags; no real credentials tracked.

**Database changes:** Only separately approved rehearsed additive migration/index/grants; preserve all committed business evidence on rollback.

**Requirements:** MIG-004.

- [ ] Capture pinned target/release/backup/restore/fence and reconciliation baseline; review canary and stop criteria before asking final release approval.
- [ ] After explicit production authorization, execute scoped handoff, verify through new and legacy readers, monitor command/source/cache/payable/report invariants.
- [ ] Exercise stop/drain/read-only recovery and forward compensation protocol; do not reopen unfenced PHP writers or restore old stock over later sales.

**Acceptance / completion checkpoint:** T-RELEASE with current target evidence, owner UAT and no unexplained stock/financial differences.

**Risk:** This audit authorizes no deployment, grants, production canary or historical repair.

## TASK-015 — Run complete integrity, security and cross-module acceptance

**Workstream:** WS-07 — Automated and regression acceptance. **Dependencies:** TASK-003 through TASK-013 as applicable; isolated DB and browser runtime available.

**Files:** Extend existing domain/application tests and purchase HTTP/repository/DB/browser tests; existing POS/inventory/returns fixtures remain unchanged except reviewed purchase integration hooks.

**Database changes:** Synthetic isolated fixtures only; failure injection never targets production.

**Requirements:** Cross-cutting validation of all requirements in verification.md.

- [ ] Run every test ID in verification.md with pre/post DB snapshots and forced detail/cache/projection/payment/audit failures.
- [ ] Run actual POS sale/return/opname/product/import/fenced legacy behaviors under concurrency, deadlock and lost-response/restart schedules.
- [ ] Run unit/type/lint/build plus authorized DB/browser tests; report skips separately and resolve every P0 failure before release checkpoint.

**Acceptance / completion checkpoint:** pnpm lint; pnpm typecheck; pnpm test; pnpm build; focused DB/browser commands below; all intended suites pass with no unexplained skips.

**Risk:** Unit/fake tests cannot replace schema/grant/concurrency/rendered acceptance; no physical device/provider claim from local tests.

## Verification commands for the later implementation

```sh
node --experimental-strip-types --test packages/domain/tests/purchase.test.mjs
node --experimental-strip-types --test packages/application/tests/purchase.test.mjs
node --experimental-strip-types --test apps/web/tests/purchase-http.test.mjs apps/web/tests/purchase-repository.test.mjs
pnpm --filter @koperasi/web exec node --env-file-if-exists=.env.local --experimental-strip-types --test tests/purchase-db.test.mjs
pnpm --filter @koperasi/web exec node tests/purchase-browser.mjs
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

The proposed DB/browser harness must refuse nonlocal/nonstaging targets and require an explicit purchase test opt-in before creating fixture data. It must test grants/target identity before any write. Exact named fixture DB/account/port is supplied at authorized setup time; it cannot be inferred from a running unrelated service. Existing `test:pos-db`, inventory DB and sales-return tests retain their own guards. Do not run a “setup/reset” command against an unknown target to make a test pass.

WS-07 coverage includes all mandatory stock cases, rollback/idempotency/version/fence/financial/security/performance/UI/regression checks. WS-08 completion requires a current rehearsal and acceptance manifest, never the presence of a plan file alone. Estimates should be produced after decision closure and staging baseline; this audit does not invent duration or staffing commitments.
