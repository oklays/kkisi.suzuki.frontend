# Change-impact analysis

| Area | Impact / boundary | Mitigation and required evidence |
|---|---|---|
| Frontend | New Purchase list/create/detail/edit/return/payment views, capabilities, breadcrumbs; purchase-only role landing | Reuse console registry/sales patterns; no route link before permission/backend ready; structured UI requirements in ui-ux.md |
| Backend | New purchase use cases/adapters, stricter validation and optimistic revisions | Single command transaction in business DB; thin routes; no HTTP calls within locks |
| Database | Existing purchase/payment/return and product fields; additive metadata/indexes | Live SHOW CREATE baseline retained; no wholesale ORM migration or quantity/type conversion |
| Inventory | Commercial Received lines must survive the existing recompute; cache delta must be exactly once | Five-source baseline and complete legacy/modern writer fence; shared lock order; reject SO/PPOB |
| Auth / branch | Existing session selects company; legacy slugs available but not mapped in console | Route permission + capability + repository company checks; allow-list cross-branch switching through existing session mechanism only |
| Pricing | Legacy receiving changes selling price, purchase price and pack factors; POS cost snapshots/report valuation depend on them | Separate price permission, explicit preview and approved chronology; no FIFO assumption or retroactive repricing |
| Supplier finance | Return netting and cache projection affect supplier payable/report output | Owner-approved net/gross and consignment rules; serialize same supplier and retain immutable events |
| Shared product projection | Legacy recompute writes products.current_stock by barcode+company | Include same-DB projection in atomic command when mapping is unique; ambiguity fails closed. Inventory all external writers before release |
| Reports | Purchase report header/payment fan-out; local/deployed QRIS drift in profit summaries | Compare deployed report fixtures and preserve all unrelated source; exports scoped and bounded |
| Queue/workers | No new queue for same-DB posting; Warehouse outbox exists but not wired | Do not wire synthetic receiving. Separate-DB integration needs explicit outbox+consumer idempotency/reconciliation, not claimed distributed ACID |
| Mock/data adapters | No packages/data abstraction in current repo; Warehouse memory-store is synthetic | Purchase uses live reader interface + deterministic test fake only; no production fallback to fixture data |
| Security | Missing legacy action/ownership checks and SQL interpolation; price/contact visibility | Harden only authorized scope during later implementation; current deliverables record defects without production exploitation |
| Deployment | New write client consumes shared connection budget; legacy remains capable of hidden writes | Pin DSNs/identity, small pool, explicit module flag and per-company writer ownership; rollback before releasing fence |
| Historical data | Orphans/invalid amounts/statuses and over-returns cannot be silently normalized | Historical reads tolerate missing data and show warnings; amendments blocked until specific reconciliation evidence |
| Regression | Checkout, sales return, SO, product edits and mobile readers share records | Concurrency and failure tests, report comparisons, all writer routes included in rollback rehearsal |

Blast radius is bounded by the authenticated company and selected product IDs. Company ownership and single-writer gating are data correctness controls, not UI preferences. A new warehouse selector, stock table, costing method, approval flow or independent Gudang connection would expand this scope and requires a separate design.
