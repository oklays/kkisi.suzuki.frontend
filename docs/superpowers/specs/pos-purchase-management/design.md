# Proposed technical design

Status: design for review; proposed files, symbols, endpoints and DDL below do not exist unless explicitly identified as reusable. Requirements are traced by section in verification.md. Production writes remain disabled until decisions and gates pass.

## Architecture and file responsibilities

Preserve current monorepo boundaries. Do not implement the older generic `apps → features → ui/core/data` template: this repository actually separates `packages/domain`, `packages/application` and app-owned infrastructure.

```text
packages/domain/src/purchase/
  index.ts                  explicit public types/errors
  calculations.ts           exact money, conversion, line identity, totals
  lifecycle.ts              allowed transitions, posting delta, correction bounds
  contracts.ts              allowlisted request/query parsing, no framework imports
packages/application/src/purchase/
  index.ts                  exports
  ports.ts                  PurchaseReadRepository / PurchaseCommandRepository
  read.ts                   scoped lists/detail/lookups/report projections
  commands.ts               save/receive/correct/cancel/payment/return orchestration
packages/domain/tests/purchase.test.mjs
packages/application/tests/purchase.test.mjs
apps/web/src/infrastructure/purchase/
  services.ts               compose read client and gated dedicated writer
  handlers.ts               guard, parse, invoke, code-only response
  errors.ts                 purchase error → HTTP mapping
apps/web/src/infrastructure/repositories/
  prisma-purchase-read.repository.ts
  prisma-purchase-command.repository.ts
apps/web/src/infrastructure/db/prisma-purchase-write.ts
apps/web/src/components/purchase/
  PurchaseScreen.tsx        list + filters, no money policy
  PurchaseForm.tsx          multi-line entry and explicit save/receive intent
  PurchaseDetail.tsx        history, audit, payment/return actions
  PurchasePayments.tsx      payment/return-settlement panel
  purchase.css              existing console/sales visual tokens
apps/web/src/app/purchase/{page.tsx,new/page.tsx,[id]/page.tsx,[id]/edit/page.tsx}
apps/web/src/app/purchase/[id]/return/page.tsx
apps/web/src/app/api/purchase/.../route.ts
apps/web/db/purchase/001_purchase_metadata.sql
apps/web/db/purchase/002_purchase_indexes.sql
apps/web/tests/purchase-{http,repository,db}.test.mjs
apps/web/tests/purchase-browser.mjs
```

Modify existing package export maps, `packages/domain/src/console/capabilities.ts`, `apps/web/src/features/console/navigation.ts`, `components/console/icons.ts`, breadcrumb mapping, and the existing POS shell navigation/session type only if required to expose the new capability. Do not invent a new supplier microservice or activate Warehouse preview adapters. Reuse exact money, session/page guard, `Prisma.sql`, existing transaction/retry/error patterns, ConsoleFrame and sales feedback/print conventions.

```mermaid
flowchart LR
 UI[Purchase pages and components] --> H[Thin API handlers and existing auth guard]
 H --> A[Application purchase read and command use cases]
 A --> D[Pure domain calculations and lifecycle]
 A --> R[Purchase repository ports]
 R --> P[App-owned Prisma adapters]
 P --> DB[(Existing TOKO MariaDB plus additive metadata)]
 DB --> C[Existing POS and inventory readers]
 A -. no live wiring .-> W[Separate synthetic Warehouse preview]
```

## Reads and historical compatibility

REQ-001, REQ-010, REQ-013, REQ-014, REQ-016, NFR-001. Use explicit column projections and decimal SQL casts: `CAST(amount AS DECIMAL(18,2))` → exact decimal string → `toMinorUnits`. Null/missing or invalid amounts remain null plus warnings, never zero. Read stored header totals; show reconciliation differences separately. Left join master product/supplier so deleted master rows do not erase history. Return both stored master ID and an explicit unavailable label; never invent past SKU, operator or stock-before.

Filter header first using company, whole-date range, code/reference, supplier, kind, purchase status and payment status. Counts and summaries use identical predicates. Line counts/qty are preaggregated, never join raw payments+raw lines into header sums. List sort allowlist: business date/id, code, supplier, grand total. Defaults date DESC,id DESC and page 25. Line page 50/max100. Lookups exact barcode and pack barcode first, then SKU/code/name prefix; `%name%` fallback bounded and measured. Do not call a legacy endpoint that writes while looking up a product.

## Lifecycle and calculations

REQ-003, REQ-011, BR-001, BR-003, BR-005, BR-006, BR-007, VAL-001, VAL-002. Pending and Ordered are nonposting saved documents; Received posts all lines. Preserve both save-and-receive directly and later receive an existing order. There is no new approval step, ordered quantity/partial receipt or required warehouse stage.

Exact base quantity = entered packs × snapshotted unitsPerPack, or entered unit quantity. If both are supplied they must agree. Fractional packs can only be accepted if represented exactly as integer units under an approved conversion input policy; initial API uses integer units and integer pack count to avoid ambiguity. A pack-barcode selection sets the pack factor but does not infer supplier lot/batch identity. Different price/tax/expiry/discount/pack or selling-price intent stays a separate line. Deterministic lock/order uses sorted distinct product IDs even with multiple lines per item.

Recommended corrected money policy for approval D-03: unit base price in sen; gross line = qty × price; line discount once (explicit fixed amount or percent); Exclusive tax added to discounted base, Inclusive tax extracted for disclosure without adding again; header discount applied once to the approved eligible subtotal; header charge/tax fields mapped explicitly; sum in sen then ceil final amount to Rupiah where retaining legacy ceiling. Rounding adjustment shown positive, legacy round_off stored negative if existing report compatibility requires it. This is a proposed resolution of contradictory legacy formulas, not a claim that the deployed app already follows it. No financial command is released before fixture examples and field mapping are approved.

Master purchase cost follows verified last-receipt cost semantics; no FIFO/weighted average. Backdated receipts and correction to older receipts must not blindly overwrite newer master prices: default reject price side effects unless receipt is latest authoritative cost event or an explicit authorized product-price correction is approved. Selling price updates need separate `items_edit` authority and explicit fields/preview. Unit/expiry/tax metadata effects are likewise reviewed and audited. Opening a purchase or changing an unsaved line does not edit product master data.

## Contracts

REQ-002, VAL-003, VAL-004. Proposed symbols:

```ts
type PurchaseContext = { companyId: number; userId: number; roleId: number };
type PurchaseStatus = 'Pending' | 'Ordered' | 'Received';
type MoneyInput = string; // canonical nonnegative decimal, at most two fractional digits
type LineInput = {
  clientLineId: string; itemId: number; quantity: number; unitsPerPack: number;
  unitPrice: MoneyInput; discount: { kind: 'fixed' | 'percent'; value: string };
  taxId: number; taxType: 'Inclusive' | 'Exclusive'; expiryDate: string | null;
  sellingPriceUpdate?: { unitPrice: MoneyInput };
};
type SavePurchase = {
  commandKey: string; expectedVersion?: number; purchaseDate: string;
  supplierId: number; referenceNo: string; status: PurchaseStatus;
  kind: 'Reguler' | 'Konsinyasi'; terms: 'Cash' | 'Kredit'; dueDate: string | null; note: string;
  supplierTaxInvoice: boolean; lines: LineInput[];
  headerDiscount: { kind: 'fixed' | 'percent'; value: string };
  headerCharges: { amount: MoneyInput; taxId: number | null };
  initialPayment?: { amount: MoneyInput; method: string; date: string; note: string };
};
type CommandResult = {
  purchaseId: number; code: string; version: number;
  status: PurchaseStatus; posting: 'not-posted' | 'posted' | 'reversed';
  eventId: number; totalSen: number; replayed: boolean;
};
interface PurchaseReadRepository {
  list(ctx: PurchaseContext, query: PurchaseQuery): Promise<PurchasePage>;
  detail(ctx: PurchaseContext, id: number, query: LinePageQuery): Promise<PurchaseDetail>;
  lookups(ctx: PurchaseContext, query: LookupQuery): Promise<LookupPage>;
}
interface PurchaseCommandRepository {
  execute(ctx: PurchaseContext, command: PurchaseCommand): Promise<CommandResult>;
  result(ctx: PurchaseContext, commandKey: string): Promise<CommandResult | null>;
}
```

The query/page/detail/command discriminated types belong in the proposed contracts/ports files; all monetary output fields use `*Sen`, input uses decimal strings and IDs use positive integers. Verified active form values are kind Reguler/Konsinyasi and terms Cash/Kredit (`purchase.php` ~133–138,187–211); actual settlement methods come from active payment-type masters. The form labels Inclusive as “Tanpa Pajak” and Exclusive as “Termasuk Pajak”, despite the calculation function adding tax for Exclusive; D-03 must resolve labels and computation together. Proposal limits are in requirements.md. A create is a new document; a correction has documentId+expectedVersion+reason and full desired line snapshot. A payment/return command has its own key, expectedVersion and source-specific amount/line fields; it cannot mutate unrelated header fields.

| Proposed endpoint | Input/output and permission |
|---|---|
| GET `/api/purchase` | Query from/to/q/supplierId/status/paymentStatus/kind/page/pageSize/sort; list/count/summary + warnings; purchase_view |
| GET `/api/purchase/{id}` | Header/lines/stored totals/posting provenance/current version/allowed actions; purchase_view + price visibility policy |
| GET `/api/purchase/lookups?type=product|supplier&q=...` | Bounded scoped minimal DTO; purchase_view plus create/edit intent permission for cost-bearing input |
| POST `/api/purchase` | SavePurchase; 201 CommandResult (replay 200); purchase_add, initialPayment additionally purchase_payment_add |
| POST `/api/purchase/{id}/receive` | key/version + approved final snapshot; 200 CommandResult; purchase_edit (finalize requires this in addition to creation authority) |
| PATCH `/api/purchase/{id}` | key/version/reason + allowed desired header/lines; 200 CommandResult; purchase_edit |
| POST `/api/purchase/{id}/cancel` | key/version/reason; 200 linked reversal result; purchase_delete mapped to reviewed cancellation policy |
| GET/POST `/api/purchase/{id}/payments` | Paginated payment read or key/version/date/method/amount/note; purchase_payment_view / purchase_payment_add |
| POST `/api/purchase/{id}/payments/{paymentId}/reverse` | key/version/reason; source reference retained; purchase_payment_delete |
| POST `/api/purchase/{id}/returns` | key/version/reason/returnDate + original-line quantities; purchase_view AND purchase_return_add (verified deployed return-add permission) |
| PATCH `/api/purchase/{id}/returns/{returnId}` | key/version/reason + replacement intended quantities; purchase_view AND purchase_return_edit (verified deployed return-edit permission) |
| GET `/api/purchase/{id}/returns` and `/{returnId}` | Scoped return history/detail with original-line linkage; purchase_view AND purchase_return_view |
| GET/POST `/api/purchase/{id}/returns/{returnId}/payments` | Return settlement read/entry, own command key/version; purchase_return_view / purchase_return_payment_add under the corrected permission policy |
| POST `/api/purchase/{id}/returns/{returnId}/payments/{paymentId}/reverse` | Reviewed compensating settlement, key/version/reason; purchase_return_payment_delete |
| GET `/api/purchase/{id}/documents?variant=invoice|rr|surat-jalan` | Safe PDF/read headers; purchase_view and approved print/price policy |
| GET `/api/purchase/report` | Filtered one-row-per-header report; purchase_report; export disabled until explicit approved export policy |
| GET `/api/purchase/commands/{key}` | Authorized same-scope result or missing; recheck original operation/price permission, never global key search |

Proposed return/payment action routes are conditional on D-03/D-04/D-05; they are part of the parity roadmap, not already shipped. Map exact existing return slugs by the deployed controller/permissions before enabling routes. Inline supplier creation reuses a separately permissioned supplier master command guarded by the verified `suppliers_add` permission if introduced; it must not piggyback purchase_add or global latest supplier queries.

The deployed Return controller checks purchase_return_view for its payment-view modal, purchase_return_add for save_payment, and purchase_return_payment_delete for delete_payment; its menu uses purchase_return_payment_add. Resolve this mismatch explicitly: recommended read gate is purchase_return_view and write gate purchase_return_payment_add. Do not invent a purchase_return_payment_view grant as an existing permission. Bind all nested IDs through the scoped purchase and return headers.

Responses: 400 INVALID_INPUT (field errors), 401 UNAUTHENTICATED, 403 FORBIDDEN/CSRF, 404 NOT_FOUND for inaccessible scoped records, 409 VERSION_CONFLICT/KEY_CONFLICT/ITEM_LOCKED/INSUFFICIENT_REVERSAL_STOCK/HISTORICAL_RECONCILIATION_REQUIRED/AMBIGUOUS_MAPPING, 422 UNSUPPORTED_POLICY, 503 PURCHASE_UNAVAILABLE/WRITE_NOT_CONFIGURED with bounded retry hint. No raw SQL, DSN, supplier contacts or stack trace. JSON no-store; PDFs private/no-store, safe filename and nosniff. Never send a normal success if mandatory rows/cache/audit did not commit.

Example, synthetic only:

```json
{"commandKey":"sample-create-0001","purchaseDate":"2026-12-09","supplierId":900001,"referenceNo":"SYNTHETIC-INV-01","status":"Received","kind":"Reguler","terms":"Cash","dueDate":null,"note":"Synthetic test only","supplierTaxInvoice":false,"headerDiscount":{"kind":"fixed","value":"0.00"},"headerCharges":{"amount":"0.00","taxId":null},"lines":[{"clientLineId":"line-1","itemId":990001,"quantity":25,"unitsPerPack":1,"unitPrice":"1000.00","discount":{"kind":"fixed","value":"0.00"},"taxId":1,"taxType":"Inclusive","expiryDate":null}]}
```

A successful synthetic no-tax result is totalSen=2500000, stock 100→125, eventId/version persisted. `status=Received` requires both create and finalize authorization under the final permission mapping.

## Transactions and ownership

REQ-004, BR-002, BR-008, NFR-002, MIG-002. **Preferred model: exclusive per-company stock-writing ownership** shared by all modern POS/inventory/purchase adapters, with PHP/uncoordinated writers technically fenced. Disabling a menu alone is insufficient: product search can recompute stock. Do not claim a new transaction can solve an old connection's unlocked absolute UPDATE. Alternative shared-lock retrofit is discussed in decisions.md.

Proposed command protocol in one business-DB ReadCommitted transaction (reuse existing 15-second timeout/bounded retry envelope initially):

1. Lock active `db_company` row, then active operator/role/permission as existing POS does. Supplier locks follow identity in sorted ID order (include old+new supplier on amendment); document header/revision locks follow, then sorted distinct product IDs. Never introduce an item→company or supplier→company inverse path. Compare every competing adapter's actual order before release.
2. Check scoped command key under company serialization. If committed and canonical hash/actor/operation match, return saved result after current authorization; if different, conflict. New command row is inserted in this transaction, not committed separately.
3. Lock existing header+metadata, compare expectedVersion, verify current status and all return/payment dependencies. Historical documents without metadata stay read-only until a reconciliation/adoption command is approved; do not assign a trusted baseline automatically.
4. Load and lock supplier, product IDs, unit/tax data; reject wrong branch, inactive/virtual/PPOB, status_so=1, invalid conversion, missing record or ambiguous mobile mapping. Validate quantities, finances and policy in the server domain. Re-read authority under lock; a client total is never used as authority.
5. For create, use auto-generated header ID, then form display code with verified company prefix/Roman period/year and padded identity. No MAX+1 or ALTER. D-06 decides current versus document date in display format; uniqueness(company_id,purchase_code) prevents collision. Populate every required legacy NOT NULL field explicitly; do not depend on permissive SQL defaults.
6. Compute per-item effective source delta = new eligible Received base quantity − prior eligible Received quantity, accounting for existing returns and cutoff. Save header/lines/statuses, taking care not to double count replaced/removed lines. Perform guarded `UPDATE db_items SET stock=stock+delta WHERE id AND company_id AND status_so=0` (and `stock>=-delta` for negative delta). Verify every affected row; no blind overwrite from an unlocked old balance. New purchase Received source is the ledger evidence; do not add a second stockentry.
7. Update explicitly approved master cost/price/pack/expiry/tax effects under those same item locks. If zero mobile products mappings exist, retain legacy no-op behavior. If exactly one mapping exists, update its stock in the same DB transaction using company+barcode+ID scope. Multiple mappings fail closed pending reconciliation. If projection is moved to a different DB later, it becomes an explicit outbox/reconciliation project.
8. Persist optional supplier payment and required payable/projection updates under supplier lock; post immutable event snapshot, version increment and saved command result. All mandatory same-DB writes participate. On error throw, rollback all. Commit only when affected rows/calculation checks agree.
9. After commit invalidate/refetch current purchase list/detail and product stock for active company. Purchase/product UI uses no-store/refetch on focus/branch change and existing stock refresh conventions. No external network operation runs while DB locks are held.

This company mutex initially serializes branch mutations like existing POS/inventory, trading throughput for known correctness. Any finer-grained change requires measured contention and a coordinated lock redesign. A lock does not stop a writer that never takes it.

## Idempotency, crash recovery and corrections

REQ-005, REQ-006, REQ-007, NFR-003, OBS-001. Proposed additive tables in migration-release.md store command hash/result, document version and immutable events. Canonical hashing includes operation, document/version, company, actor, dates, ordered line identities, normalized sen/quantities, terms, tax/discount/price intent. It excludes UI-only row position, formatting and trace IDs. Sort semantically interchangeable lines only; do not erase distinctions between different price/expiry lines. Receipt replay must compare full content, not merely same key existence.

Deadlock/lock timeout retries restart the entire transaction with the same key, maximum three attempts with bounded jitter inside request budget; fail 503 after exhaustion. Unique-key losers roll back and reread committed command. A lost response after commit is recovered with GET command result or identical POST. No committed command means a retry with the same key is safe; do not generate another key for uncertainty. Failed transactions leave no posting/audit success row. No TTL deletes committed financial command evidence in this phase.

Versioned edit applies only delta (25→30 adds 5), with immutable before/after snapshots. Reversal of received stock checks current stock availability and all returns/payment dependencies. **Recommended cancellation representation for D-04: linked full supplier-return/reversal records counted by existing formula, plus a cancellation audit event, preserving the original Received source.** It does not delete the purchase or add a new unrecognized header status. Example original +25 and linked −25 cancel to zero contribution. Partial prior return reduces remaining reversible quantity; paid/returned/ambiguous documents require the explicit approved financial settlement workflow or are rejected. A nonreceived cancellation can be represented in metadata with no stock effect and hidden from active lists by derived status; existing history remains readable. Do not silently invent a legacy Cancelled status or reuse db_stockentry for a commercial reversal.

## Returns and payments

REQ-008, REQ-009, REQ-015, BR-004. Retain separate supplier return header/detail/payment families. Link return quantities to the original line in immutable metadata; legacy tables only carry item/purchase, so multiple future same-item attribute lines require this explicit source-line reference in audit snapshot. Bound cumulative return/cancellation to original net eligible base quantity and check stock before reversal. Editing returns applies quantity and financial delta to the previously posted return, never subtracts the full amount again. Separate payment reversals retain source evidence and use approved compensating representation; do not insert arbitrary negative payments that make legacy status logic undefined.

Legacy grand_total is already return-netted in some paths. Preserve legacy historical stored amounts; for new documents keep original gross/net component snapshots in immutable event JSON and project the approved net header for legacy consumers. Recompute supplier purchase_due and return_due without double netting, with one locked supplier snapshot. `db_supplier_payments` remains a compatibility projection if still required; source entries and audit events remain authoritative. Consignment returns and payment eligibility must be approved independently, not inferred from ordinary Credit behavior. No supplier-payment engine is copied from customer refunds.

## Authorization, scope and audit

SEC-001–SEC-005, OBS-001–OBS-002. Extend existing capabilities (`toko.purchase.view/create/edit/cancel/return/payments/price/print` proposed), backed by verified `purchase_*`, supplier and item slugs. A capability adds no authority beyond server checks. All mutations need `guard(...csrf:true)` and explicit permission; all reads/lookups/commands/results/print/report need session and scope. Recheck active user/role/grant in the command DB transaction; page gate alone is insufficient. Each operation that needs multiple permissions uses explicit AND checks after guard, whose array option is OR.

Company is session-derived and never assigned from body/query. Admin uses existing authorized company switch; no global list unless a separately approved report scope exists. Scope header AND lines/product/supplier joins, key replay, payment IDs and return IDs. Price visibility is a D-07 policy, including lookup, response snapshots, replay, PDF and exports; no grant is auto-created by audit.

Audit event stores company, operator ID, document and revision, source table/ID, item ID/barcode snapshot, quantity delta, trustworthy locked before/after cache, monetary/price effects, timestamp, reason and reversal/previous-event references. New events are immutable and same-transaction mandatory. Failed attempts emit code-only diagnostic logs without committed movement. Track submit latency, retries, rollback, duplicate replay/conflict and reconciliation differences. Never log request bodies, supplier contacts, credentials or raw query errors. No external telemetry service is introduced.

## Migration and UI

MIG-001–MIG-004 and REQ-012 are specified in migration-release.md and ui-ux.md. Pure/domain and read work can precede a writer fence; operational write acceptance and any production release cannot. Contract changes remain behind a module flag until all dependencies and permissions are verified.

## Requirement-to-design index

| Requirement | Design responsibility |
|---|---|
| REQ-001 | Reads section; Retain history; correct date/count defects |
| REQ-002 | Commands section; Preserve supplier/date/reference/terms/kind |
| REQ-003 | Lifecycle section; BR-001 |
| REQ-004 | Transactions section; BR-002 |
| REQ-005 | Idempotency section; Persist key and result in same DB transaction |
| REQ-006 | Corrections section; BR-005 |
| REQ-007 | Corrections section; Proposed business change D-04 |
| REQ-008 | Returns and payments section; BR-004 |
| REQ-009 | Returns and payments section; BR-004 |
| REQ-010 | Reads section; SKU search is an explicit enhancement |
| REQ-011 | Calculations section; BR-003/BR-006/BR-007 |
| REQ-012 | UI section; No mandatory approval or narrow multi-line drawer |
| REQ-013 | Reads section; Optional aggregate export only after permission and limits |
| REQ-014 | Historical compatibility section; Never invent historical stock-before or zero cost |
| REQ-015 | Returns and payments section; D-05; not ordinary purchase accounting by assumption |
| REQ-016 | Scope section; Company is stock scope; D-02 |
| BR-001 | Lifecycle section; Preserved statuses; no approval/partial receiving |
| BR-002 | Transactions section; Avoid duplicate balance/ledger |
| BR-003 | Calculations section; D-03 |
| BR-004 | Returns and payments section; D-03/D-05 |
| BR-005 | Calculations section; No unique purchase/product restriction on future lines |
| BR-006 | Calculations section; D-03 approval before financial implementation |
| BR-007 | Calculations section; Explicit correction to unsafe legacy side effect |
| BR-008 | Transactions section; Historical period policy D-06 |
| VAL-001 | Calculations section; Fractional base quantities unsupported |
| VAL-002 | Calculations section; Free goods policy explicit; no null→zero coercion |
| VAL-003 | Transactions section; Historical missing master allowed for read only |
| VAL-004 | Contracts section; 200 lines and 256 KiB command proposal; confirm operational limits |
| SEC-001 | Authorization section; No permission inherited merely from menu visibility |
| SEC-002 | Scope section; Admin changes active company through existing authorized flow |
| SEC-003 | Authorization section; No new authentication system |
| SEC-004 | Authorization section; No runtime ALTER or credentials in output |
| SEC-005 | Authorization section; View-price policy D-07 |
| NFR-001 | Reads section; Targets proposed, not achieved |
| NFR-002 | Transactions section; Fence legacy before stock writes |
| NFR-003 | Idempotency section; No distributed transaction claim |
| OBS-001 | Audit section; Before/after stock only if locked and trustworthy |
| OBS-002 | Audit section; Failed rollback leaves no committed movement event |
| MIG-001 | Migration section; No production migration in audit |
| MIG-002 | Ownership section; D-01 is release-critical |
| MIG-003 | Historical compatibility section; Separate authorized remediation project |
| MIG-004 | Migration section; Release requires explicit authorization |


## Implementation reconciliation

The implementation centralizes mutations in POST `/api/purchase/commands` with an allowlisted operation envelope and retains GET `/api/purchase/commands/{key}` for result recovery through the read pool. This keeps version, permission, auditing and retry rules in one entry point. Route-specific reads and PDFs remain separate. The runtime adapter only permits the named disposable loopback MariaDB fixture under explicit opt-in. The staging command handling of regular positive payments, uncompensated simple returns and full cancellation is an implementation and verification subset. Nonzero unresolved taxes, discounts, charges, protected historical records, consignment, price-changing corrections, return amendments and payment reversal do not have operational policy approval.

Against the small staging fixture, the command validates expected stock against all five sources in one batch after source rows are written and before changing the cache. A pre-existing mismatch aborts the full transaction. This adds one staging aggregate query and is measured as part of the adapter benchmark. Physical item locks remain independently required. A quantity correction does not repeat previous master price changes. For a directly received or finalized document, master updates have an explicit price privilege and the same transaction. The row comparison uses the existing POS persistence ceiling to preserve sen when crossing legacy DOUBLE columns.

View prices follows purchase_view parity for historical detail. PDF variants cap width/row count and use existing PDF tooling. Aggregate export remains gated. See [implementation evidence](implementation/PROGRESS.md) for actual paths, tests and release restrictions.
