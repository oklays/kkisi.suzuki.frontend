# Current-state analysis

## Repository and instructions

Baseline: branch `master-dev`, HEAD `8c7fc4cf` (`Merge master into master-dev: loan application review`), ahead of `origin/master-dev` by two commits at discovery. Existing untracked work: a savings XLSX, `docs/audits/simpanan-wajib-2026/`, `members.md` and `outputs/`. Preserved. The ignored legacy tree and `.local/` contain operational material; Git status alone cannot prove their deployed parity.

Read: root `README.md`, `CLAUDE.md`, `apps/web/AGENTS.md`, `docs/migration/DATA_OWNERSHIP.md`, `module-boundaries.md`, stock-writer contract and refactor conventions. Root `AGENTS.md`, `.agents/rules.md` and `docs/architecture/` were not present. `module-boundaries.md` contains older `src/domain` examples; the current root README and actual `packages/domain` / `packages/application` code take precedence for proposed file locations. `apps/web/AGENTS.md` requires installed Next.js guides before writing application code; no application code is written in this assignment.

## Verified architecture and reuse

| Concern | Existing location / behavior | Purchase implication |
|---|---|---|
| Workspace | root `package.json`, `pnpm-workspace.yaml`; pnpm 10; web, mobile, domain/application packages | Extend existing packages, no new service/package/framework |
| Framework | `apps/web/package.json`: Next `^16.3.7`, React `^19.2.0`, Prisma 6.12, mysql2, lucide-react | These are manifest constraints, not a claim about deployed installed versions |
| Layering | Pure `packages/domain/src`; use cases/ports in `packages/application/src`; web-owned persistence | Domain must not import Prisma, React, Node or app code |
| Routes | `apps/web/src/app/{pos,sales,products,inventory}` and `api/{pos,sales,inventory}` | Add `/purchase` alongside established English routes |
| Console | `src/features/console/navigation.ts`; domain `console/{navigation,capabilities}.ts`; `ConsoleFrame`, `PageBreadcrumbs`, `icons.ts` | Add Pembelian under TOKO & POS and permission-derived capabilities |
| Authentication | `infrastructure/auth/{http,container,page-guard,cookies,keys}.ts`; application `auth/validate-session.usecase.ts` | Reuse authenticated cookie/session, active company and CSRF; no second login |
| API guard | `guard()` in `auth/http.ts` validates session, optional permission and write origin/content type/CSRF; responses no-store | Every route needs action permission and branch scope, including lookups/print |
| Capability mapping | `packages/domain/src/console/capabilities.ts` batches legacy permission slugs; no purchase slugs mapped yet | Extend vocabulary/mapping and MANAGEMENT landing policy for purchase-only managers |
| DB read/write | `infrastructure/db/{prisma,prisma-pos-write,prisma-inventory-write,deployment-guard}.ts` | Separate dedicated purchase writer and flag, pinned target, pool budget and no DDL privilege |
| Product master | application `inventory/{read-master-products,add-products,edit-products,management}.ts`, app Prisma product adapters | Reuse projections/validation where purchasing needs match; supplier adapter is missing |
| Stock opname | application `inventory/management.ts`, `prisma-inventory.repository.ts`, `/inventory` | Existing branch/document/item locks and `status_so` must be honored |
| POS | `prisma-pos.repository.ts` finalizes sale, sale lines and guarded stock decrement in one ReadCommitted transaction | Purchase must share company→identity→document→item lock conventions |
| Sales return | `prisma-sales-return.repository.ts`, `sales-return-ledger.ts` | Reuse recovery/testing patterns, not customer refund accounting as supplier payment logic |
| Money | domain `money/money.ts:toMinorUnits`, `rupiah.ts`; sales repository casts/maps amounts to exact decimal strings then integer sen | Keep money out of Float arithmetic; do not use Prisma Float as calculation source |
| UI | `components/sales/{SalesScreen,SalesFilters,SalesDetail,SalesFeedback}.tsx`, `sales.css`; `components/inventory/InventoryScreen.tsx` | Reuse interaction/style patterns; there is no existing `components/ui` library to assume |
| Barcode | `components/pos/{ProductCatalog,PosScreen}.tsx` supports focused text/scanner entry and exact barcode lookup | Reuse semantics, not entire cashier screen/state; camera support unverified |
| Warehouse | `infrastructure/warehouse/{synthetic-world,memory-store,preview-flag}.ts`; domain/application warehouse packages | Existing visible receiving screens are synthetic, not a live Gudang receiving backend |
| Warehouse posting | `toko-stock-applier.ts` explicitly not wired, requires LedgerWriter; stock contract docs/tests | Commercial purchase must not activate this adapter or post twice |
| Tests | Node `--experimental-strip-types --test`, local opt-in DB tests, Playwright browser scripts | Extend established runners; no new test framework needed |

`apps/web/prisma/schema.prisma` currently maps product, company, sales and register subsets, not purchase/supplier tables. Existing repositories use parameterized `Prisma.sql` for unmapped legacy tables. Prefer the same pattern over wholesale Prisma introspection or autogenerated migrations.

## Existing operational capabilities and limits

POS checkout, sales history/detail/payment reads/export, sales returns, product management and stock opname have source implementations. This audit does not certify their current deployed flags or production acceptance. Stock transfer/distribution and receiving under `/console/warehouse` explicitly describe synthetic previews. Warehouse persistence/outbox tests and staging adapters do not establish live cross-database delivery.

The root `DATA_OWNERSHIP.md` mandates one writer during cutover. Existing adapters show modern atomic deltas and legacy absolute recomputes can target the same logical stock. This audit has not established an effective production fence for every writer. Historical ownership tables and old release docs are not sufficient evidence of today's operational ownership.

## Environments inspected

| Environment | Current evidence | Limit |
|---|---|---|
| Local checkout | Git baseline; installed Node test runner; source; ignored legacy tree | No Docker daemon; no fixture DB started/reset |
| Legacy production | SSH to authorized Niagahoster account; deployed source snapshot; PHP CLI 5.6.40; MariaDB 10.11.20; CI stricton false | CLI version does not independently establish web SAPI configuration |
| Production DB | InnoDB DDL; two-second bounded read-only transactions; aggregate checks; no visible target triggers | Routine `proc_stock_opname` exists but definition returned null; its body and external callers remain unverified |
| Legacy HTTP | `/purchase` 200 + Refresh to logout, empty body without session | Authenticated rendering and workflows unverified; no saved session recovered through an available browser surface |
| Next.js DEV/production | Deployment manifests under `deploy/genesis/`, target/pool/write safeguards in source | Remote current Next.js release, flags and account grants not inspected in this audit; old GCP docs are historical |

No new queue is needed for a transaction confined to the legacy database. Auth/session storage may be a separate database: session read validation is not claimed as atomic with inventory writes. Recheck operator/role/permission in the business transaction, as existing POS adapters do. External mobile/product readers and separate Gudang writers require explicit ownership evidence before release.

## Evidence navigation

Deployed hashes: `evidence/source-manifest.json`. Schema: `evidence/production-schema.sql`. Production predicates/results: `evidence/readonly-checks.sql`, `readonly-results.json`, `runtime-results.json`. Legacy route completeness: `evidence/legacy-endpoints.md`. Local checks: `baseline-tests.log`, `reproduction.mjs`, `reproduction.log`.

The source manifest records one actual difference: deployed `Reports_model.php` omits local QRIS additions in two profit summaries (local approximately lines 509–525 and 626–642). Purchase-report logic examined by symbol matches, but line offsets differ; cite deployed symbol names for reports. This drift must be preserved in release preparation, not overwritten by copying a complete local legacy directory.
