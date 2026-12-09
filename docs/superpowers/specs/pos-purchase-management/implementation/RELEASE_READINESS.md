> Superseded on 10 December 2026 by [RELEASE_READINESS_REPORT.md](RELEASE_READINESS_REPORT.md). Kept as the Phase 2 record.

# Decisions and release gates

Status **NOT READY — CRITICAL UNRESOLVED RISKS** for operational activation. The application writer is reachable only with an explicit staging flag, a dedicated database name, paired loopback DSNs and a separate writer account. Production configuration is rejected regardless of the generic POS write flag. The whole module is also behind `PURCHASE_MODULE_ENABLED`, default off. With it off, the console hides both Pembelian entries, `/purchase` pages answer 404 and every `/api/purchase` route answers 404 before reading a session or the database. Merging this branch therefore exposes nothing until a release enables the flag.

| Decision | Classification | Implemented choice and evidence | Remaining |
|---|---|---|---|
| D-01 | Operational release dependency | Modern purchase follows company → identity → supplier → document → item locks and passes a concurrent Prisma POS checkout test. A separate two-connection test reproduces legacy absolute overwrite. | Prove all incompatible legacy writers are fenced in selected scope before supporting operational activation. |
| D-02 | Verified existing scope | Active company is the receiving scope. Warehouse remains zero in new source headers and has no write scope. | No separate warehouse quantity behavior. |
| D-03 | Material financial business policy | Exact sen calculator, confirmed percentage defect fixture, zero-tax/zero-discount whole-Rupiah regular staging commands. Master pricing effects versioned. Distinct purchase and selling price, with explicit items_edit for selling updates. | Finance approval for tax, discount order, rounding, pack/master updates, payable/netting, chronological cost, partial settlement and refund semantics. |
| D-04 | Material reversal policy | Isolated eligible full cancellation uses linked Return records and preserves original purchase source. Quantity correction posts only delta. Paid/returned/suspicious records are restricted. | Approval for operational cancellation, return correction and paid reversal rules. |
| D-05 | Material consignment policy | Reads retain kind and related transactions. Commands return unsupported for consignment. | Approved settlement/return/valuation fixtures. |
| D-06 | Mixed technical and business | Existing business-time Roman month/year code shape with database identity after insert. Source dates before 2025 and future dates excluded from staging commands. Newer received purchase protects cost chronology. | Confirm business-period/backdating scope and numbering with representative legacy readers. |
| D-07 | Verified legacy action permissions and material export policy | purchase_view price/history parity, correctly layered add/edit, payment, return and price mutation grants. | Confirm print and export policy before release. |
| D-08 | External dependency | Procedure exists per audit and definition remains unreadable. Staging POS updates primary cache, while its adapter does not update the separate products projection. | Confirm owner, caller, grants, external writes and projection strategy. |

## Writer ownership and observed compatibility

| Writer | Ownership strategy | Compatibility evidence | Activation status |
|---|---|---|---|
| Next.js Purchase | Dedicated staging account and lock order | Concurrent purchase, key replay, correction and supplier payment tests | Isolated staging only |
| Next.js POS checkout | Existing company/item locking | Actual PrismaPosRepository ran concurrently, primary stock matched five-source SQL oracle | Existing application path; no release change |
| Next.js inventory adjustment, SO and sales return | Existing guarded locks | Purchase rejects SO-locked test product; cross-adapter concurrency regression remains to run | Existing application paths |
| Legacy POS, purchase, returns, Items/autocomplete, imports and SO | Fence all incompatible writers before enabling operational writes | Two SQL sessions showed 100 → 95 on sale and a stale legacy-style rewrite to 100 while source remained 95. The app mutex cannot prevent this rewrite. | Legacy production unchanged; coexistence unverified |
| products mobile projection | Unique scoped mapping updated in purchase transaction | POS does not update this projection, so final projection can lag when POS commits after a purchase despite correct primary stock | Dependent ownership and reconciliation unresolved |
| Roles/jobs/triggers/procedure/external writers | Inventory and validate real grants/callers | Live schema audit found no visible target triggers. proc_stock_opname definition unavailable. Separate Warehouse preview is synthetic. | Unverified, production gate open |

## Gate register

| Gate | Status | Evidence | Remaining |
|---|---|---|---|
| GATE-01 Inventory formula | PARTIAL | Exact five-source SQL oracle and isolated controlled stock changes match. | Opening/cutoff reconciliation and mobile projection behavior in operational scope. |
| GATE-02 Writer ownership | BLOCKED | Stale legacy-style absolute update reproduced. | Operations must demonstrate effective all-path fencing and external ownership. |
| GATE-03 Historical exceptions | PARTIAL | Read warnings, immutable legacy rows, dry-run classifier and no mutation without metadata. | Owner review of historical candidates and adoption scope. |
| GATE-04 Financial rules | BLOCKED | Exact money and regular positive payments/simple returns tested with synthetic fixture policy. | Finance decisions D-03, D-04, D-05, D-06. |
| GATE-05 Transaction reliability | PARTIAL | Eight atomic failure checkpoints, version conflict, replay and matched source/cache through POS concurrency. | Complete financial reversal and policy-dependent matrix; targeted lock timeout and external writer testing. |
| GATE-06 Database compatibility | PARTIAL | Metadata migration/grants and index rehearsal with retained equivalent index. | Target grants, stored procedure definition and external consumers. |
| GATE-07 Security | PARTIAL | Page/API action, actor/branch and CSRF tests. Route guard scans pass again. Module flag defaults off. Staging configuration fails closed for production. | Verify real production role/grant policy when approved. |
| GATE-08 Functional acceptance | PARTIAL | Isolated DB tests and two browser suites (read/create and detail actions) with five-source stock checks. See BROWSER_ACCEPTANCE.md. | Policy-dependent workflows and release UAT. |
| GATE-09 Performance/build | PARTIAL | Existing build baseline, query indexes and benchmark protocol. | Full production-volume endpoint, write contention and tail-latency metrics. |
| GATE-10 Release/recovery | BLOCKED | Same-key recovery and additive rollback plan documented. | Live fence rehearsal, owner decisions and separate authorization. |
