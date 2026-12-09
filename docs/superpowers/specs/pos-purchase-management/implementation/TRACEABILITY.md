# Implementation traceability

The original EARS criteria remain in requirements.md and the planned acceptance tests remain in verification.md. “Verified” means the listed scope was exercised. It does not mark an entire task complete where other acceptance conditions are open.

| Requirement | Priority | Task | Test family | Implemented path | Evidence | Actual scope and remaining work |
|---|---|---|---|---|---|---|
| REQ-001 | P1 | TASK-004 | T-READ | Read repository, Page DTO and scoped list | purchase-history.test.mjs and authenticated browser | Verified |
| REQ-002 | P1 | TASK-005 | T-CREATE | Command adapter and PurchaseForm | purchase-db.test.mjs, browser fixture | Verified in staging |
| REQ-003 | P0 | TASK-006 | T-STOCK | Received source row, stock guard and cache update | purchase-db.test.mjs independent five-source oracle, including a receipt into legacy negative stock and a Pending save that leaves stock and prices unchanged | Verified in staging |
| REQ-004 | P0 | TASK-006 | T-FAIL | Whole business transaction | purchase-db.test.mjs eight failure checkpoints | Verified in staging |
| REQ-005 | P0 | TASK-005 | T-IDEM | Company/key/hash/actor command outcome | purchase-db.test.mjs and command HTTP tests | Verified in staging |
| REQ-006 | P0 | TASK-007 | T-EDIT | Versioned revision and quantity delta | purchase-db.test.mjs; eligible bounded correction | Partial, returned/paid and product removal rules gated |
| REQ-007 | P0 | TASK-007 | T-REV | Linked return compensation or metadata-only pre-receipt cancellation | purchase-db.test.mjs simple unpaid receipt; cancellation refused with no change when a later POS sale consumed the stock; browser same-key retry | Partial, paid/returned cases gated |
| REQ-008 | P0 | TASK-008 | T-RETURN | Original-line remaining quantity, stock/payable deltas and audit | purchase-db.test.mjs partial return and over-return rejection | Partial, financial return correction and settlements gated |
| REQ-009 | P0 | TASK-008 | T-PAY | Payment source, projection and status in same transaction | purchase-db.test.mjs split payment, replay, overpayment | Partial, approved reversal/settlement representation open |
| REQ-010 | P1 | TASK-004 | T-LOOKUP | Supplier and exact barcode/pack lookup with bounded projections | purchase-history.test.mjs and authenticated API | Verified for selection; separate supplier creation omitted by design |
| REQ-011 | P0 | TASK-003 | T-MONEY | Pure monetary calculators and server exact amounts | purchase.test.mjs before/after mathematical fixtures | Partial, unresolved policies not active |
| REQ-012 | P1 | TASK-010 | T-UI | Console pages, protected staging forms and recovery | purchase-browser.mjs and purchase-actions-browser.mjs (return with lost response, payment, cancellation retried with the same key, stale version, correction delta) with five-source checks; module flag test | Partial, scanner/printer/200% zoom and release UAT open |
| REQ-013 | P1 | TASK-011 | T-REPORT | Scoped paginated reporting and PDF documents | purchase-history.test.mjs and purchase-document.test.mjs | Partial, operational legacy document proof and export approval open |
| REQ-014 | P0 | TASK-009 | T-HIST | Historical warnings and no writes without metadata | purchase-reconciliation.test.mjs, history tests and drifted-item DB fixture | Verified for read and new-write prevention; historical remediation requires separate authorization |
| REQ-015 | P1 | TASK-008 | T-CONSIGN | Preserved historical kind and scoped reads | read projections, command kind gate | Blocked for consignment commands |
| REQ-016 | P0 | TASK-004 | T-SCOPE | Session-scoped reads and DB writer ownership | history/command HTTP tests, crossed product-branch and supplier-branch DB attempts | Verified for current company scope; per-warehouse balance outside approved scope |
| BR-001 | P0 | TASK-006 | T-STOCK | Received source row, stock guard and cache update | purchase-db.test.mjs independent five-source oracle | Verified in staging |
| BR-002 | P0 | TASK-006 | T-STOCK | Received source row, stock guard and cache update | purchase-db.test.mjs independent five-source oracle | Verified in staging |
| BR-003 | P0 | TASK-003 | T-MONEY | Pure monetary calculators and server exact amounts | purchase.test.mjs before/after mathematical fixtures | Partial, unresolved policies not active |
| BR-004 | P0 | TASK-008 | T-RETURN | Original-line remaining quantity, stock/payable deltas and audit | purchase-db.test.mjs partial return and over-return rejection | Partial, financial return correction and settlements gated |
| BR-005 | P0 | TASK-003 | T-LINES | Attribute-sensitive line grouping and packages | purchase.test.mjs | Partial, multiple price effects for one item are gated at receipt |
| BR-006 | P0 | TASK-003 | T-MONEY | Pure monetary calculators and server exact amounts | purchase.test.mjs before/after mathematical fixtures | Partial, unresolved policies not active |
| BR-007 | P0 | TASK-006 | T-PRICE | Explicit items_edit effects, previous/current values and latest-date protection | purchase-db.test.mjs price test: denied without items_edit, applied with it, older receipt refused, cost-only update keeps selling price | Partial, finance approval and price reversal policy open |
| BR-008 | P0 | TASK-006 | T-HIST | Historical warnings and no writes without metadata | purchase-reconciliation.test.mjs, history tests and drifted-item DB fixture | Verified in reconciliation and local guard; production backdating policy remains open |
| VAL-001 | P0 | TASK-003 | T-VAL | Strict parsers, limits, active IDs and money checks | purchase.test.mjs, command HTTP and DB fixtures | Verified for implemented flows |
| VAL-002 | P0 | TASK-003 | T-VAL | Strict parsers, limits, active IDs and money checks | purchase.test.mjs, command HTTP and DB fixtures | Verified for implemented flows |
| VAL-003 | P0 | TASK-005 | T-SEC | Independent session, role, CSRF and writer grant controls | purchase-command-http.test.mjs, history tests and least-privilege fixture | Verified in staging |
| VAL-004 | P1 | TASK-004 | T-VAL | Strict parsers, limits, active IDs and money checks | purchase.test.mjs, command HTTP and DB fixtures | Verified for implemented flows |
| SEC-001 | P0 | TASK-002 | T-SEC | Independent session, role, CSRF and writer grant controls; module release flag | purchase-command-http.test.mjs, history tests, purchase-module-flag.test.mjs, auth-route-guard-scan and least-privilege fixture | Verified in staging |
| SEC-002 | P0 | TASK-002 | T-SCOPE | Session-scoped reads and DB writer ownership | history/command HTTP tests and crossed product-branch DB attempt | Verified in staging |
| SEC-003 | P0 | TASK-002 | T-SEC | Independent session, role, CSRF and writer grant controls | purchase-command-http.test.mjs, history tests and least-privilege fixture | Verified in staging |
| SEC-004 | P0 | TASK-005 | T-SEC | Independent session, role, CSRF and writer grant controls | purchase-command-http.test.mjs, history tests and least-privilege fixture | Verified in staging |
| SEC-005 | P0 | TASK-011 | T-SEC | Independent session, role, CSRF and writer grant controls | purchase-command-http.test.mjs, history tests and least-privilege fixture | Partial, report redaction and replay verified; exact print/export policy open |
| NFR-001 | P2 | TASK-012 | T-PERF | Projected/bounded SQL with additive indexes | Performance evidence | Partial, representative application-level tail latency/lock budgets open |
| NFR-002 | P0 | TASK-006 | T-CON | Compatible modern company lock, bounded retry and stock guard | Concurrent purchase/POS and legacy stale-write schedule | Partial, legacy coexistence unsafe |
| NFR-003 | P0 | TASK-005 | T-IDEM | Company/key/hash/actor command outcome | purchase-db.test.mjs and command HTTP tests | Verified in staging |
| OBS-001 | P0 | TASK-005 | T-AUDIT | Same-transaction immutable event/version/key | purchase-db.test.mjs and grant rehearsal | Verified in staging |
| OBS-002 | P1 | TASK-012 | T-OBS | Code-only errors/outcomes and elapsed time | command HTTP and isolated logs | Partial, production operational monitoring readiness open |
| MIG-001 | P0 | TASK-013 | T-MIG | Additive MariaDB schema and reviewed indexes | [migration-release.md](../migration-release.md) local rehearsal and purchase-migration.test.mjs | Verified in isolated rehearsal |
| MIG-002 | P0 | TASK-001 | T-FENCE | Dedicated staging-only writer path | READINESS legacy two-session demonstration | Blocked for operational writer |
| MIG-003 | P0 | TASK-009 | T-HIST | Historical warnings and no writes without metadata | purchase-reconciliation.test.mjs, history tests and drifted-item DB fixture | Dry run verified; production corrections require separate authorization |
| MIG-004 | P0 | TASK-014 | T-RELEASE | Readiness gates and rollback artifacts | Release readiness and migration rehearsal | Blocked for production release |
