# Option C: KOSIPA loan decisions on the self-managed MariaDB (.178)

Date: 19 December 2026. Links the loan-decision plan ([2026-12-19-kosipa-prd-loan-decision-monitor-admin.md](../../plans/2026-12-19-kosipa-prd-loan-decision-monitor-admin.md), option C) to this migration. Goal from the owner: `monitor_admin` can use **Posting**, **Setujui** and **Tolak** in KOSIPA Next.js, while the legacy KOSIPA screens keep working.

## What option C solves and what it does not

| Blocker found on 19 Dec | Niagahoster | After this migration |
|---|---|---|
| Dedicated loan writer with UPDATE on decision columns only | cPanel grants per database only (confirmed: every one of the 15 captured accounts is database-level) | **Solved.** We hold root. Column-level grants proven 17/17 on MariaDB 10.11.20 with the production schema: [evidence](evidence/option-c/loan-writer-grants-rehearsal-2026-12-19.txt), [SQL](../../../migration/sql/kosipa-loan-writer-178.sql) |
| Connection capacity (`legacy_pool=12/12`, Niagahoster `max_user_connections=20` shared with legacy PHP) | Hard limit of the host | **Solved.** `max_connections=400`, per-account cap `MAX_USER_CONNECTIONS 2` for the writer, guard profile `LEGACY_DB_PROVIDER=self-managed` (ceiling 40, all pools counted) |
| Two administrators must request and approve `kosipa.loan.prepare` / `kosipa.loan.approve` for `monitor_admin` | Application rule | **Not changed by the migration.** Still done in **Pengaturan → Akses KOSIPA** with two named admins other than `monitor_admin`. Writing approvals directly with SQL is not part of this plan, because the audit would then name people who did not act |
| PHP screens can overwrite a decision (legacy-shared mode) | Application rule | **Not changed.** Plan §2 (status guard in PHP or a pilot with documents assigned to one app) still applies |

## Cross-check of the plan and this spec (19 Dec 2026)

| # | Finding | Fixed in |
|---|---|---|
| X-1 | Runbook C10 said "change the DSN host only". genesis-web refuses to start that way: each of `LEGACY_DB`, `AUTH_DB`, `CONSOLE_DB` also needs `TRANSPORT=direct`, `ALLOW_REMOTE_*`, `*_TLS`, and new `*_SERVER_HOSTNAME/PORT` | [cutover-runbook.md § Env switch](cutover-runbook.md#env-switch-c10) |
| X-2 | `@@hostname` of the DB container is its id, which changes on every recreate, so the pinned server identity would break the app after any DB restart with recreate | `hostname: kkisi-mariadb` in [compose.db.yml](scripts/compose.db.yml) |
| X-3 | The PSS (Link Simpanan Wajib) config accepted only `127.0.0.1:3307` in production, so the feature would have stopped after cutover | `apps/web/src/infrastructure/public-savings/production/config.ts` accepts `LEGACY_DB_HOST:PORT` when the provider is self-managed; tests in `pss-production-unit.test.mjs` |
| X-4 | The startup budget never counted the KOSIPA writer pools (master, member, savings, loan, request) or the purchase writer. The plan's "16, 17 with the loan writer" is right; the log's 12/12 understates it | `LEGACY_DB_PROVIDER` in `deployment-guard.ts`; `additionalLegacyPools()` in `startup-check.ts`. Niagahoster: reported as `uncounted_pool=N`, behaviour unchanged. Self-managed: counted and enforced |
| X-5 | `web` in both compose stacks waits for a healthy `db-tunnel`, and `netns` is not on any DB network | `deploy/genesis/docker-compose.selfdb.yml`, `deploy/mobile_kkisi/docker-compose.selfdb.yml` (merge checked with `docker compose config`) |
| X-6 | The spec assumed table-level grants for the `nx*` accounts. They are database-level, and identical to uapi | [users-grants-definers.md](users-grants-definers.md#capture-status-updated-19-dec-2026) |
| X-7 | G7 (network block .178 → srv149) is no longer active: ports 65002, 3306 and 443 answered from .178 on 19 Dec 10:11 UTC | README gates |

## Order of work

1. **Migration first, unchanged scope.** Rehearsal 2, then the cutover night per the runbook. No loan-writer or grant change happens in the same window: the acceptance (A1–A7) compares against the source, and an extra account in that window only adds noise.
2. **After GO #2 and one quiet business day:** create `n1608204_nxkloan` with [kosipa-loan-writer-178.sql](../../../migration/sql/kosipa-loan-writer-178.sql), run its STEP 3 and STEP 4 checks, save the output without the password.
3. **Release** with `DATABASE_URL_KOSIPA_LOAN_WRITE` (pool 1), `LEGACY_DB_CONNECTION_BUDGET` raised to the logged sum plus headroom, and the plan §4 flags (`KOSIPA_LOAN_WRITES_ENABLED=true`, `loan.decision` added to `KOSIPA_WRITE_OWNERSHIP`, `KOSIPA_LOAN_DECISION_LEGACY_SHARED=true`). Use the normal release scripts (prepare/build/activate); the candidate smoke must show `provider=self-managed`.
4. **Grants for `monitor_admin`** in Akses KOSIPA by two admins (plan §3). Then the three-document check of plan §4.
5. Rollback per plan §5. The DB rollback of the runbook is only needed if the migration itself is rolled back.

## Still open (owner)

- `n1608204_kkisi_auth` dump (cPanel → Download a MySQL Database Backup), needed for rehearsal 2.
- G2 window date, G3 IAK whitelist, G4 SMTP/SMS, G5 DNS TTL, G6 `dev.smartkkisi`.
- Approval to build the production target (Phase 1: LV `kkisi-db`, `/opt/apps/kkisi-db`) on .178.
- The second grant administrator for `monitor_admin`.
