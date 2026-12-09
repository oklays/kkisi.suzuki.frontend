# Decisions, risks and readiness

All decisions below are proposals for review. Technical defaults not affecting business semantics may proceed within later approved implementation; unresolved financial/ownership rules gate only dependent work. No production access change or historical repair is authorized by this document.

| ID | Verified behavior / issue | Alternatives and recommendation | Impact / compatibility / acceptance |
|---|---|---|---|
| D-01 P0 writer ownership | PHP recomputes absolute stock; modern POS/returns use deltas; hidden lookup/import/mobile writers exist | **Recommend exclusive modern write ownership per agreed company/context**, fencing every PHP stock entry point. Alternative retrofit all PHP writers with same company/item transaction locks; larger cross-app change. Alternative leave purchase writes on PHP and ship modern read-only history temporarily | No mixed unfenced writes. Existing DATA_OWNERSHIP rule retained. Prove T-FENCE/T-CON including external accounts/routines before activation; owner+operations decision |
| D-02 P0 destination | Zero warehouse masters and all warehouse_id=0; stock on company-owned db_items | **Recommend company/store destination only** for this module; warehouse shown unavailable. Alternative full per-warehouse redesign across POS/transfer/opname as separate project | Does not create fake warehouse isolation. New module remains scoped to branch; owner accepts destination wording |
| D-03 P0 financial policy | Conflicting discount/tax formulas; legacy Received changes cost/selling price; returns mutate net header total; periodic HPP differs from per-line snapshot cost | **Recommend corrected once-only exact-money calculations**, preserve last-cost/periodic-report semantics and explicit selling-price update authority. Approve line/header tax base, discount order, ceiling and legacy field mappings using numeric fixtures. Alternative preserve legacy formulas would retain confirmed errors and is not recommended | Business/finance sign-off required. Do not retroactively recompute posted amounts. New snapshots retain gross/net; parity tests must cover old readers and supplier due |
| D-04 P0 amendments/cancel | Posted edit/delete permitted without reliable reversal/audit; legacy delete defects | **Recommend versioned correction and linked supplier-return compensation for cancellation**, preserving original purchase source. Block paid/returned/ambiguous cases until settlement path approved. Alternative restrict all posted edits and use authorized returns only | Changes destructive-delete semantics explicitly; requires operational acceptance. No new header Cancelled value until compatibility proven. Insufficient reversal stock fails closed |
| D-05 P0 consignment | Distinct konsinyasi lists/save/return/payment conditions share source tables; no formal policy inferred | **Recommend preserve separate kind and read history; finance confirms exact payable/return/payment eligibility before enabling its commands**. Alternative temporary regular-only write launch must be an explicit scoped release with consignment parity outstanding | Full module is not complete if valid consignment behavior is omitted. Review source fixture examples for sold/returned/settled consigned goods |
| D-06 P1 chronology/numbering | Codes use current Roman month/year and MAX id; stock formula ignores purchase dates before 2025; latest cost can be overwritten by backdated save | **Recommend auto-increment identity with legacy display format using current server business period for parity**, separately record actual purchase date; restrict closed/precutoff posting. Alternative code period from document date is a visible rule change | Confirm backdating window/latest-price authority and historical adoption rules; no hidden opening-stock reset or changed cutoff |
| D-07 P1 price/print/export | purchase_view links detail, but detail gate requires add/edit; no independent cost-view permission in inspected flow | **Recommend purchase_view can read prices for parity, with dedicated authorized items_edit for selling-price writes; print follows view and document variant**. Separate price/export grants can be introduced only as an explicit policy change; aggregate export needs approved permission/limits | Avoid privilege escalation and accidental lockout of existing viewers. Recheck all lookup/replay/PDF response fields; no grants auto-created |
| D-08 P0 routine/external writer visibility | proc_stock_opname body null; products may have other application writers; Next.js remote flags/grants not inspected | Obtain routine definition/callers, account/job/consumer inventory and current runtime write configuration before fence design acceptance | Not a reason to stop pure domain/read specification work; blocks claim of complete production concurrency safety |

## Risks with explicit operational evidence gaps

| Risk | Evidence / confidence | Mitigation and closure proof |
|---|---|---|
| Legacy source drift | 42/43 matching, report QRIS delta confirmed | Selective reviewed release manifest; never copy whole legacy tree |
| Historical missing/invalid rows | A-01–A-08 confirmed aggregate matches, causes unverified | Isolated restore + candidate reconciliation + scoped mutation block |
| Cache correctness and 2025 boundary | Formula confirmed; all-item equality not measured | Exact recompute on consistent restore and freeze baseline |
| Monetary semantics | Code contradictions locally reproduced/source-confirmed | Finance-approved fixture ledger and old-reader report comparison |
| Schema/index migration locks | Live DDL confirmed; new DDL rehearsal not run | Current clone dry run, measured locks/storage/write cost |
| Authenticated UI/device acceptance | Browser host unavailable, unauthenticated Refresh verified | Owner/staging session UI acceptance, real scanner and print review when requested |
| Runtime deployment state | Next.js source guards confirmed; remote current release/flags not checked | Operations target/release/grant/flag attestation and safe reader verification |
| Performance capacity | EXPLAIN only; twenty local related tests, no MariaDB load benchmark | T-PERF with production-like volume/skew, explicit accepted p95/lock targets |

## Readiness by dimension

| Dimension | Status | Justification / remaining gate |
|---|---|---|
| Business requirements | READY WITH DOCUMENTED CONDITIONS | Functional inventory and parity complete at source/data level; D-03–D-07 need approval and authenticated flow validation |
| Technical architecture | READY WITH DOCUMENTED CONDITIONS | Fits actual package/adapters; command/lock/API design specified; D-01/D-08 are external prerequisites |
| Database compatibility | READY WITH DOCUMENTED CONDITIONS | Live exact DDL and proposed additive changes supplied; MariaDB rehearsal and report/return compatibility unrun |
| Inventory integrity | NOT READY — CRITICAL UNRESOLVED RISKS | No proven all-writer fence or trustworthy cache baseline; confirmed historical anomalies and unresolved routine/external writers |
| Security | READY WITH DOCUMENTED CONDITIONS | Action/scope/CSRF/query/grant controls specified; actual new endpoints and grants do not exist and cannot be certified |
| Full implementation readiness | NOT READY — CRITICAL UNRESOLVED RISKS | D-01/D-03/D-04/D-05/D-08 must resolve before operational transaction work/activation; independent read/domain tasks may proceed after spec approval |

Audit completion is distinguished from runtime verification. All requested discovery/planning topics are addressed with evidence or explicit limits/closure plans; authenticated Purchase workflow acceptance, staging migration/concurrency/performance tests, historical per-record root causes and complete external-writer proof remain open. No future implementation task is marked complete by this audit.
