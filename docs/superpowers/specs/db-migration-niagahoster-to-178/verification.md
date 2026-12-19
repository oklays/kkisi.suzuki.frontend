# Verification: "100% exact as of the last transaction"

"Exact" is defined here, not assumed. The target is accepted only if **every check below passes for all 9 databases**. Any mismatch means NO-GO, and the source stays primary.

Snapshot account: `SELECT, SHOW VIEW, TRIGGER` on `n1608204\_%`.* plus `SELECT` on `mysql.proc`. Without `TRIGGER`, triggers are invisible (rehearsal 1, F-4).

Tooling: [scripts/snapshot.php](scripts/snapshot.php) (read-only, byte-level), [scripts/compare.py](scripts/compare.py), [scripts/grants-capture.php](scripts/grants-capture.php).

**Tested on 10 Dec 2026:** `snapshot.php` ran on srv149 under PHP 5.6 and PHP 8.2 against `smart_kopkar_toko` (155 tables, 12,144 rows, under 1 s) and `smart_kopkar_gudang` (48 tables, 115,803 rows, about 1 s). Two Gudang snapshots taken 1.5 s apart, one under each PHP version, compared **IDENTICAL**. The method is deterministic. Estimated time for `smart_kopkar` (3.8 M rows) is under 1 minute.

## 1. Freeze proof (the "as-of" moment)

1. All writers are in maintenance (runbook step C2).
2. Snapshot **A** of all 9 databases.
3. Wait 5 minutes.
4. Snapshot **B**. `compare.py A B` must print IDENTICAL for every DB. That proves no writer is still active, including ones nobody remembered.
5. Produce the **as-of certificate** from snapshot B: per database, the newest value of each business timestamp column and the maximum ID of each transaction table. At minimum: `db_sales`, `db_salespayments`, `db_salesitems`, `db_salesreturn`, `db_purchase`, `db_stockentry`, `db_items_stock`, `trans_simpanan*`, `trans_pinjaman*`, `m_anggota`, `db_notifikasi`, `orders`, `oauth_access_tokens`, PPOB transaction tables, and the same tables in Gudang. The operator and a finance witness sign it with the wall-clock time (WIB).

## 2. Data equality (per database)

Snapshot **T** of the restored target, then `compare.py B T`. Per base table:

| Field | Meaning |
|---|---|
| `rows` | exact `COUNT(*)` |
| `content_hash` | order-independent aggregate (SUM and BIT_XOR of MD5) over `HEX()` of every column of every row. Byte-exact: a charset conversion, a changed zero date, a truncated decimal or a lost row all show up |
| `max_ai_col`, `auto_increment` | next IDs. Invoice and document numbering continues seamlessly |
| `columns_hash`, `indexes_hash`, `engine`, `collation` | DDL equality, including the latin1/utf8mb3/utf8mb4 mix |

Plus views (definer, security, definition MD5), triggers, events, foreign keys and totals. Required result: **IDENTICAL** for all 9 DBs. The output is saved under `evidence/cutover/`.

## 3. Procedures and views (root-level)

- The 10 procedure bodies are not visible to app users on the source. Compare them as root on both sides of the dump: the MD5 of each `CREATE PROCEDURE` block in the cPanel root-level dump must equal `SHOW CREATE PROCEDURE` on the target (`SNAP_ROUTINES=1` as root on the target).
- At cutover, prove that the procedures did not change since the rehearsal backup. `LAST_ALTERED` and `CREATED` for all 10 must be unchanged; the app user can read these (today: 2024-12-29).
- Every view executes on the target: `SELECT * FROM <view> LIMIT 0` for all 45. That catches missing definers (error 1449) without running heavy queries.
- Call `x_proc_create_matrix` once in a **scratch copy** of the target with a past period, and compare its output table with the same call on a rehearsal copy. Never call it on the live target outside the payroll process.

## 4. Accounts and grants

- For each of the 21 accounts: `SHOW GRANTS` on the target equals the source (cPanel `mysql.sql` and the per-user capture). Twins `@10.250.10.%` must equal their `@localhost` original line by line, apart from the host.
- No account outside the documented list exists (`SELECT user, host FROM mysql.user`).
- Every DSN in `/opt/apps/genesis.web/.env.production` (11) and `/opt/apps/kkisi-mobile/.env.production` (2), plus the legacy configs (2 users), logs in from its own container.
- Negative tests: `nxread` cannot INSERT; `nxpos` cannot touch a table outside its grant; root cannot log in over the network.

## 5. Server behaviour

| Check | Expected |
|---|---|
| `@@sql_mode` | `NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION` |
| `SELECT NOW()` on the target vs `date` in WIB | equal (± 1 s) |
| `@@character_set_server`, `@@collation_server` | latin1 / latin1_swedish_ci |
| Scratch DB: insert `'0000-00-00'` into a DATE column, insert a too-long string into VARCHAR(5) | both succeed with a warning (as on the source) |
| `@@lower_case_table_names`, `@@explicit_defaults_for_timestamp`, `@@max_allowed_packet` | 0, 1, 268435456 |

## 6. Application smoke tests (after the DSN and DNS switch)

| App | Test | Write? |
|---|---|---|
| smart.kkisitb2.id | login, `/health/ready` 200 with all checks `true`, open POS, Pembelian list, KOSIPA console | read |
| smart POS | one real sale by the cashier on duty, then compare `db_sales` + `db_salespayments` + `db_items` stock with the legacy report | write, agreed with ops |
| app.kkisitb2.id | member login, member data and Simpanan Wajib balance load | read |
| tokonew | login, sales list, one receipt reprint | read |
| kosipa | login, member list, `v_trans_pinjaman`-backed screen, matrix report for a past month | read |
| gudang | login, stock report | read |
| smartkkisi API | mobile login (oauth token issued), member balance; PPOB **inquiry** only, no purchase | token write |
| IAK callback | `POST` from IAK reaches the new host (check the nginx log on the first real callback) | |

## 7. After go-live

- First hour: watch error logs of every container and nginx 5xx counts. Compare a live sales total per hour with the same hour the previous week.
- 14 days: once a day, check that **nothing writes to the old Niagahoster DBs** (`information_schema.TABLES.UPDATE_TIME` unchanged since the freeze). Any write there means a forgotten writer or a stale DNS cache: investigate the same day.
- The first nightly backup and the first weekly restore test pass.

## Acceptance

| # | Criterion | Evidence |
|---|---|---|
| A1 | Freeze proof A = B for all 9 DBs | `evidence/cutover/freeze-*.txt` |
| A2 | Source B = target T for all 9 DBs | `evidence/cutover/compare-*.txt` |
| A3 | 10 procedure bodies equal; 45 views execute | `evidence/cutover/routines.txt` |
| A4 | 21 accounts, grants equal, all DSNs log in | `evidence/cutover/grants-diff.txt` (hashes removed) |
| A5 | Server behaviour table passes | `evidence/cutover/server.txt` |
| A6 | Smoke tests pass | checklist signed by ops |
| A7 | As-of certificate signed | `evidence/cutover/as-of-certificate.md` |
