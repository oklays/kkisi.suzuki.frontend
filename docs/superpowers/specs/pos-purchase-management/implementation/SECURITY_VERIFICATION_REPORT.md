# Security verification report (WS-16)

All checks ran locally: unit and HTTP-handler tests without a database, DB tests on the isolated fixture with real accounts, and browser tests against a local server. No production system was tested.

## Release switches

| Control | Default | Verified behaviour | Test |
|---|---|---|---|
| `PURCHASE_MODULE_ENABLED` | Off (`false` in `.env.example`; anything other than exactly `true` is off) | Menu entries hidden; `/purchase` pages 404; all 11 `/api/purchase` handlers, export included, answer 404 before touching the session or database | `purchase-module-flag.test.mjs` 4/4 (export route added in Phase 3) |
| `PURCHASE_WRITES_ENABLED` | Unset | Production writes also need `ALLOW_PRODUCTION_DB_WRITE=true`, the deployment allowlist, `PURCHASE_WRITE_DATABASE` equal to the legacy database name, and a write account distinct from the reader and from every other writer. Without all of them, writes fail closed with `WRITE_NOT_CONFIGURED`. | `purchase-command-config.test.mjs` 2/2 |
| `PURCHASE_STAGING_WRITES` | `0` | Local mode only: loopback host, database `kkisi_purchase_staging`, non-root dedicated account. Refused in production. | Same |
| `PURCHASE_FINANCIAL_POLICY` | Unset | Without `baseline-v1`, tax, discount, charges and fractional totals return `UNSUPPORTED_POLICY` | Domain tests |
| Database fence | Every company `legacy` | Even with all flags on, a command needs the company's purchase domain owned by Next.js | `purchase-fence.test.mjs` 5/5 |

Navigation and writes are gated separately: turning on the module shows history and reports. Writes need the separate write flag, the production acknowledgement and the fence transfer.

## Request controls

| Control | Test |
|---|---|
| Session required on every page and API | `purchase-command-http.test.mjs`, `auth-route-guard-scan.test.mjs` |
| CSRF (origin, referer fallback, JSON only, token bound to the session) on every command | `purchase-command-http.test.mjs`, `auth-csrf-branch.test.mjs` |
| Company scope from the session, never from the request | `purchase-history.test.mjs` ("readers authorize current company before invoking any repository"), `purchase-export.test.mjs` |
| Per-operation permission (create, edit, payment, return, price update with `items_edit`) | `purchase-command-http.test.mjs`, `purchase-detail-actions.test.mjs` |
| Command result recovery needs the original permissions and does not reveal revoked outcomes | `purchase-command-http.test.mjs` |
| Prices hidden without `purchase_view`, in reads, sort and export | `purchase-history.test.mjs`, `purchase-export.test.mjs` |
| Export needs `purchase_report`; page parameters refused; over 5,000 rows refused | `purchase-export.test.mjs` |
| Spreadsheet formula injection neutralised | `purchase-export.test.mjs` (checks the sheet XML) |
| PDF documents: one variant parameter from a fixed list; others refused | `purchase-document.test.mjs` |
| Strict input parsing; unknown fields and duplicate line identities refused | `packages/domain/tests/purchase.test.mjs` |

## Database privileges

| Control | Evidence |
|---|---|
| The purchase writer has column-limited grants: no DDL, no DELETE on business tables | `purchase-migration.test.mjs` |
| The writer cannot change fence ownership or registrations | `purchase-fence.test.mjs` |
| The legacy account, even with DML on the whole schema, cannot change ownership or register itself | `purchase-fence.test.mjs` |
| An inventory account with schema-wide DML cannot change the fence or write Next.js-owned purchases | `purchase-cross-module.test.mjs` |
| Fence routines run as `SQL SECURITY DEFINER` and decide by the session user, so the definer must be the schema owner and never the legacy account | Production prerequisite, unverified |

## Data handling

- Command logs and errors carry codes and elapsed time, not supplier names or amounts.
- The committed H-05 report and query contain aggregates only.
- Fixture passwords are generated per run and kept outside the repository. No credential is committed. `.local/` is ignored by Git.

## Open items

1. Production role inventory: which roles hold `purchase_view`, `purchase_report`, `purchase_add`, `purchase_edit`, `purchase_delete`, `purchase_payment_add`, `purchase_payment_view`, `purchase_return_add`, `purchase_return_view` and `items_edit` today. Not read in Phase 3.
2. Fence definer and legacy-account checks on production (see [WRITER_OWNERSHIP_AND_FENCING.md](WRITER_OWNERSHIP_AND_FENCING.md)).
3. Print policy: who may print documents with prices. The PDF route needs `purchase_view` today.
4. Rate limiting for the export. It is capped by rows, not by frequency.
