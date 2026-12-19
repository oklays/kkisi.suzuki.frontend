# Rehearsal 1 report: 10 December 2026

**Result: PASS for the 8 databases restored. Zero unexplained differences.** `n1608204_kkisi_auth` is not included yet: its dump was not in `backup_docs/`. Grants for the `nx*` accounts are still open (G1). This rehearsal ran while production was live, so tables written after each dump time differ on purpose. Byte-for-byte equality for every table is proven only at cutover, after the write freeze.

## What was done

| Step | Detail |
|---|---|
| Inputs | 8 dumps from cPanel → "Download a MySQL Database Backup", downloaded by the owner to `backup_docs/` (gitignored). Dump end times: smart_kopkar 15:53:19, gudang 16:31:07, toko 16:31:26, Next.js DBs 16:40:34–16:41:25 WIB. sha256 values in `evidence/rehearsal-1/dumps.sha256`; verified on .178 after transfer (8 × OK) |
| Target | .178 `/opt/apps/kkisi-db-rh`, container `kkisi-mariadb-rh`, `mariadb:10.11@sha256:aed943ea…` = **10.11.20, the same patch level as the source**. Internal network `kkisi-db-rh` 10.250.11.0/24, **no published port**, 3 GiB / 4 CPU limit, `my.cnf` from `scripts/` (buffer pool 1 GiB). Named volumes. Production containers untouched |
| Server parity | `sql_mode=NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION`, latin1/latin1_swedish_ci, `time_zone=SYSTEM`, `system_time_zone=WIB`, `NOW()` = WIB wall clock, `lower_case_table_names=0`, `explicit_defaults_for_timestamp=1`, `max_allowed_packet=256M`: **all equal to srv149** |
| Accounts (rehearsal only) | Definers created **locked, without passwords, with the cPanel uapi aggregate privileges**: `n1608204@localhost`, `n1608204_kkisi@%.%.%.%`, `n1608204_nxmviewdef@localhost`, `n1608204_nxcddl@localhost`, `n1608204_nxcon@localhost`. Verification account `kkisi_verify@10.250.11.%` (SELECT, SHOW VIEW, TRIGGER on `n1608204\_%`, SELECT on `mysql.proc`). Not the final grants |
| Restore | 8 × `exit=0`, **0 errors**, about 105 s in total (smart_kopkar 100 s). Order: definers → databases → smart_kopkar → gudang → toko → console → member_auth → pss → ledger → member_view (its views read smart_kopkar) |

## Verification

Snapshots with `scripts/snapshot.php`. The source ran read-only on srv149 at 17:00 WIB as the app users; the target ran in container `kkisi-snap:php82` at 16:59–17:00 WIB. Full comparison output: `evidence/rehearsal-1/cmp-*.txt`.

| Database | Tables | Byte-identical | Different, and the source `UPDATE_TIME` is after the dump time (live writes) | Unexplained |
|---|---|---|---|---|
| smart_kopkar | 283 | **261** | 22 (POS: `db_sales*`, `db_cart`, `db_items`; purchases; KOSIPA `trans_pinjaman*`, `m_anggota`; mobile `oauth_access_tokens`, `device_info`, `orders`) | **0** |
| smart_kopkar_gudang | 48 | **45** | 3 (`db_customer_payments`, `db_customers`, `db_items_stock`) | **0** |
| smart_kopkar_toko | 155 | **155 (IDENTICAL)** | 0 | **0** |

Also verified:
- **Procedures:** the metadata of all 10 equals the source (definer `root@localhost`, `SECURITY DEFINER`, `sql_mode`), and all **10 bodies are present** on the target.
- **Views:** 45 in smart_kopkar and 28 in member_view (27 `nxmviewdef@localhost`, 1 `root@localhost`). Definers are equal to the source. **All 73 run** (`SELECT * … LIMIT 0`), with no error 1449.
- **Triggers:** 6 in `kkisi_console`, all present (definers `nxcddl@localhost` ×4, `nxcon@localhost` ×2). The first target snapshot showed 0 because the verification account lacked `TRIGGER`. Fixed, and documented below.
- **Schema defaults, server variables, foreign keys, events:** equal.
- Next.js DBs (no source snapshot possible from srv149): console 3 tables / 230 rows, member_auth 5 / 95, pss 7 / 40, ledger 1 / 2, member_view 28 views. Each matches the `CREATE TABLE` and `INSERT` counts in its dump.

### The 346 "Data truncated" warnings (1265) are harmless: proven

They come from ENUM columns (`db_items.tax_type`, `db_purchase.discount_to_all_type` / `other_charges_input_type`, `db_purchaseitems.discount_type` / `tax_type_input`, `db_stockentry.note`). On the source, these rows already hold the ENUM error value `''`. The legacy app wrote them in non-strict mode. Restoring `''` raises the warning and stores the same value. Proof:
1. `smart_kopkar_toko` raised 64 of these warnings and is **155/155 byte-identical** to the source.
2. For smart_kopkar, the four tables are live, so whole-table hashes could not be compared. A row-level check (ids up to the dump-time maximum) gave identical counts and an identical MD5 over `id:HEX(value)` on both sides: db_items 19,706 rows / 26 empty, db_purchase 5,750 / 193, db_purchaseitems 63,515 / 1,438, db_stockentry 5,821 / 845. See `evidence/rehearsal-1/enum-*.txt`.

The 15 warnings 1906 are generated columns in `kkisi_console`. The server recomputes them, which is expected.

## Corrections to the plan found by this rehearsal

| # | Finding | Change |
|---|---|---|
| F-1 | `conf.d` created with umask 077 → MariaDB cannot read it | Config directory 0755, file 0644; secrets stay 0700/0600 |
| F-2 | Compose prefixes named volumes with the project name. Pre-creating `kkisi-db-rh-binlog` did not help: the binlog directory was owned by root, so startup failed | Production uses bind mounts on the LV (`/srv/kkisi-db/binlog`, `chown 999:999`), as in `compose.db.yml` |
| F-3 | Root has no unix-socket login in the official image | Use a 0600 `/root/.my.cnf` inside the container, created from the secret |
| F-4 | The verification account needs `TRIGGER` to see triggers in `information_schema` | Verification account = `SELECT, SHOW VIEW, TRIGGER` on `n1608204\_%`.* plus `SELECT` on `mysql.proc` |
| F-5 | A per-DB cPanel dump has no `CREATE DATABASE`. The production default charset of the 6 Next.js DBs is unknown (tables carry explicit charsets, so data is unaffected) | Rehearsal used latin1 (cPanel default). Confirm `information_schema.SCHEMATA` through each `nx*` DSN before cutover |
| F-6 | The dumps start with the MariaDB sandbox marker | Restore only with a MariaDB ≥ 10.11.8 client (the container's own client) |
| F-7 | `kkisi_member_view` has 1 view with `DEFINER=root@localhost` | Exists on the target; no action |

## Still open before rehearsal 2

1. **Dump of `n1608204_kkisi_auth`** (owner, cPanel, same method).
2. **Exact grants for the 16 non-legacy accounts.** grants-capture for the 11 `nx*` logins on .178 (needs srv149 connectivity), plus a Niagahoster ticket for `nxbak`, `nxcddl`, `nxmviewdef`, `n1608204@localhost` and all `@%.%.%.%` rows.
3. Legacy docroot copy and app smoke tests against `kkisi-mariadb-rh` (runbook Phase 2, steps 6–7).
4. Gates G2–G7.

## Rehearsal environment state

`kkisi-mariadb-rh` keeps running on .178 for the next rehearsal steps. It holds **production data as of 10 Dec 15:53–16:41 WIB**, is reachable only on the internal Docker network, and its dumps are stored 0600 in `/opt/apps/kkisi-db-rh/dumps`. Remove it with `docker compose down -v` in `/opt/apps/kkisi-db-rh` plus `rm -rf /opt/apps/kkisi-db-rh/dumps` once rehearsals finish. It must never be connected to an app that serves users.
