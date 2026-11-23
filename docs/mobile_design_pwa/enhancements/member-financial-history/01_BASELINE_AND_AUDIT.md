# Baseline and audit

Reviewed on 23 November 2026 (Asia/Jakarta) at `master-dev` `7282a7a4`, two commits ahead of its remote-tracking branch. The existing changes were three tracked Finder metadata files and two untracked FA-03A UAT documents. Their paths are outside this work.

| Baseline command | Result |
|---|---|
| `pnpm typecheck` | All four workspace packages passed. |
| `pnpm lint` | 0 errors, 7 existing warnings. PWA-only lint was clean. |
| `pnpm test` | 1,275 passed, 237 skipped and 4 marked TODO across the workspace, including 46 PWA tests. |
| `pnpm mobile:test:integration` | 19 passed against the PWA's synthetic MariaDB and restricted reader. |
| `pnpm mobile:build` and `pnpm build` | PWA and Console production builds passed. |
| `E2E_SCREENSHOTS=0 pnpm mobile:test:e2e` | 29 of 29 steps passed in Chromium against the built PWA and synthetic database. |

## Findings before edits

| Workstream | Classification and evidence |
|---|---|
| WS-01 | Misleading history scope and credit comparison. `transactions.server.ts` read 60 POS rows plus 40 online orders before applying the period filter while the page said “60 terakhir”. Saldo summed up to 50 gross purchases using NIK variants, while its used-credit figure used the full POS-rule month with the canonical NIK and returns. |
| WS-02 | Existing source supports Cash with verified linkage. Next checkout writes both member ID and NIK with one sale, its lines and its payment. Legacy POS submits both fields. The PWA matched only NIK, showed payment only in details, omitted the POS receipt number for ordinary store sales and showed Final sales with linked returns as simply complete. Generic legacy sales can use a customer ID alone, so an ID-only record does not establish POS member ownership. |
| WS-03 | Missing interaction. `/potongan` already loaded all known components for up to 12 member payroll rows, but the historical cards were static. `Simpanan > Potongan` showed recurring configurations and change requests as static rows. These rows represent different records. |
| WS-04 | Verified read-side defect. The PWA read only `trans_simpanan_penarikan.doc_status`. Legacy debit rejection can leave that request at POSTING, and a repeat posting action can put an already decided request back at POSTING. A synthetic request reproduces Diproses when the ledger decision is already terminal. The actual September 2025 case still requires a precise authorized lookup. |
| WS-05 | Missing persistent action. The change-deduction link came after the list on both Potongan surfaces. Both screens currently use document scrolling and a fixed global bottom nav. |

Sources and table semantics are in [Data mapping](02_DATA_MAPPING.md).
