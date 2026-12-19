# Current state (verified 10 Dec 2026)

Source host `srv149.niagahoster.com` (217.21.72.51, cPanel account `n1608204`, Singapore). SSH port 65002 from the operator Mac. Target host `117.54.42.178` (SSH port 1980).

## 1. Database server (source)

Read through `SELECT @@…` as `n1608204_kkisi`. The values are identical for the Gudang connection.

| Variable | Source value | Migration consequence |
|---|---|---|
| version | `10.11.20-MariaDB-cll-lve` | Target `mariadb:10.11` (same LTS line, patch ≥ 10.11.20) |
| `sql_mode` | `NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION` (**not strict**) | Target must use exactly this. The 10.11 default adds `STRICT_TRANS_TABLES` and `ERROR_FOR_DIVISION_BY_ZERO`, which would break legacy inserts (zero dates, truncation) |
| `time_zone` / `system_time_zone` | `SYSTEM` / `WIB` | Container `TZ=Asia/Jakarta`, `default-time-zone=SYSTEM`. `NOW()` must keep returning WIB |
| `character_set_server` / `collation_server` | `latin1` / `latin1_swedish_ci` | Copy. Tables without an explicit charset inherit it |
| `lower_case_table_names` | `0` | Linux default, keep |
| `explicit_defaults_for_timestamp` | `1` | Copy |
| `max_allowed_packet` | 256 MiB | Copy |
| `innodb_file_per_table` / row format | `1` / `dynamic` | Default |
| `log_bin` | `OFF` (format MIXED) | **No CDC or replication from the source is possible.** The cutover needs a write freeze |
| `event_scheduler` | `OFF` | Keep OFF (there are no events) |

## 2. Databases

Sizes come from cPanel `uapi Mysql list_databases`. Object counts come from `information_schema` (as the app user, 14:59 WIB).

| Database | Size | Base tables | Views | Routines | Triggers / events | Exact rows | Collations (tables) | Activity |
|---|---|---|---|---|---|---|---|---|
| `n1608204_smart_kopkar` | 1,063.7 MiB (827 MiB data+index) | 283 InnoDB | 45 | 10 procedures | 0 / 0 | 3,836,349 | 181 latin1_swedish_ci, 97 utf8mb4_unicode_ci, 5 utf8mb3_unicode_ci | Live: `db_sales` 14:57:24, `oauth_access_tokens` 14:59:36 |
| `n1608204_smart_kopkar_gudang` | 79.3 MiB | 48 InnoDB | 0 | 0 | 0 / 0 | 115,803 | latin1 only | Live: `db_sales` 14:51:42 |
| `n1608204_smart_kopkar_toko` | 22.5 MiB | 155 InnoDB | 0 | 0 | 0 / 0 | 12,144 | 78 latin1, 76 utf8mb4, 1 utf8mb3 | **Dormant** (newest dates 2023–2024). Migrate as an archive |
| `n1608204_kkisi_auth` | 0.2 MiB | not read | | | | | | Next.js sessions |
| `n1608204_kkisi_console` | 0.4 MiB | not read | | | | | | Next.js console |
| `n1608204_kkisi_member_auth` | 0.4 MiB | not read | | | | | | PWA member auth |
| `n1608204_kkisi_member_view` | 0.2 MiB | not read | | | | | | PWA read views over `smart_kopkar` |
| `n1608204_kkisi_pss` | 0.7 MiB | not read | | | | | | Simpanan Wajib secure link |
| `n1608204_kosipa_ledger` | 0.1 MiB | not read | | | | | | KOSIPA command ledger |

Column collations in `smart_kopkar`: latin1 1,566 columns, utf8mb4_unicode_ci 453, utf8mb4_general_ci 47, utf8mb3_unicode_ci 13. **The mix must be preserved byte for byte. Converting to utf8mb4 is out of scope and must not happen during this migration.**

Zero dates (`0000-00-00`) are present in 26 `smart_kopkar` tables and 16 Gudang tables. Examples: `db_inventory_so_dtl.expire` has 123,992 rows, `db_items.created_date` 4,049. Restoring them requires the non-strict `sql_mode`.

### Views (45) and definers

- 42 views: `DEFINER=n1608204@localhost` (the cPanel main MySQL account). Examples: `v_matrix_*`, `v_trans_*`, `v_kartu_simpanan`, `v_saldo_awal`, `x_report_outstanding_cicilan`.
- 3 views: `DEFINER=n1608204_kkisi@%.%.%.%`. These are `v_trans_penarikan_simpanan`, `v_trans_pinjaman` and `v_trans_simpanan_kas_new`. On 10 Dec, `v_trans_pinjaman` and `v_trans_penarikan_simpanan` executed, so that account exists on the source.
- All are `SQL SECURITY DEFINER`. On the target, every definer account must exist with the same privileges, or the views fail with error 1449.
- `v_trans_simpanan_kas_new` did not finish within 15 s (`LIMIT 1`). This is not a migration issue, but note it for performance.

### Procedures (10), all `DEFINER=root@localhost`, last altered 2024-12-29

`proc_hari_simpanan`, `proc_outstanding_pinjman`, `proc_simpanan`, `proc_simpanan_outstanding`, `proc_stock_opname`, `xproc_report_outstanding_cicilan`, `xproc_update_saldo_akhir`, `x_proc_create_matrix`, `x_proc_create_matrix_dtl`, `x_proc_create_shu`.

**Verified 10 Dec:** the app user sees `ROUTINE_DEFINITION = NULL` for all 10, `SHOW CREATE PROCEDURE` returns a NULL body, and `mysql.proc` is denied (1142). The bodies are not in the repo either, because the local dump has stubs only. **The only source is a root-level dump (gate G1).**

## 3. Database users (18) and DB-level privileges (cPanel view)

| User | Database(s) | Privileges (uapi aggregate) | Used by |
|---|---|---|---|
| `n1608204_kkisi` | smart_kopkar | all except GRANT (ALTER…UPDATE, 18 privs) | TOKO legacy, KOSIPA, smartkkisi Laravel, dev.smartkkisi |
| `n1608204_Mugiwara` | smart_kopkar_gudang (ALL), smart_kopkar_toko (18 privs) | | Gudang |
| `n1608204_nxread` | smart_kopkar | SELECT | genesis `DATABASE_URL` |
| `n1608204_nxpos` | smart_kopkar | SELECT, INSERT, UPDATE, DELETE | `DATABASE_URL_WRITE` |
| `n1608204_nxreg` | smart_kopkar | SELECT, INSERT, UPDATE, DELETE | `DATABASE_URL_REGISTER_WRITE` |
| `n1608204_nxret` | smart_kopkar | SELECT, INSERT, UPDATE | `DATABASE_URL_RETURN_WRITE` |
| `n1608204_nxinv` | smart_kopkar | SELECT, INSERT, UPDATE, DELETE | `DATABASE_URL_INVENTORY_WRITE` |
| `n1608204_nxprd` | smart_kopkar | SELECT, INSERT, UPDATE | `DATABASE_URL_PRODUCT_WRITE` |
| `n1608204_nxkmas` | smart_kopkar (S,I,U), kosipa_ledger (S,I) | | `DATABASE_URL_KOSIPA_MASTER_WRITE` |
| `n1608204_nxkreq` | smart_kopkar (S,I), kosipa_ledger (S,I) | | `DATABASE_URL_KOSIPA_REQUEST_WRITE` |
| `n1608204_nxbak` | smart_kopkar | SELECT, LOCK TABLES, SHOW VIEW, EVENT, TRIGGER | Backup user (not in any env) |
| `n1608204_nxmviewdef` | smart_kopkar | SELECT | Definer of `kkisi_member_view` views (not in any env) |
| `n1608204_nxauth` | kkisi_auth | S, I, U, D | `DATABASE_URL_AUTH` |
| `n1608204_nxcon` | kkisi_console | S, I, U | `DATABASE_URL_CONSOLE` |
| `n1608204_nxcddl` | kkisi_console | SELECT, TRIGGER | Console DDL/definer (not in any env) |
| `n1608204_nxmauth` | kkisi_member_auth | S, I, U, D | PWA `DATABASE_URL_MEMBER_AUTH` |
| `n1608204_nxmread` | kkisi_member_view | SELECT | PWA `DATABASE_URL_MEMBER_READ` |
| `n1608204_nxpss` | kkisi_pss | S, I, U | `DATABASE_URL_PSS` |

**Remote MySQL hosts (cPanel `get_host_notes`):** `%.%.%.%`, `117.54.42.178` ("New Other Server"), `117.54.42.184`, `34.101.195.90` ("IP SERVER TEMPORARY GCP"). cPanel creates every user above once per host, so the source has roughly 18 × 5 account rows plus `n1608204@localhost`. Port 3306 on 217.21.72.51 accepted a TCP connection from the operator's network on 10 Dec 2026.

The uapi view is an aggregate. The repo SQL proves the real grants are table-level (for example `GRANT SELECT, INSERT ON n1608204_smart_kopkar.db_salespaymentsreturn TO <RETURN_USER>`). Exact capture: [users-grants-definers.md](users-grants-definers.md). `n1608204_nxmwrite` appears in `docs/migration/sql/mobile-member-pwa-production.sql` but is **not** provisioned in production.

## 4. Applications and files

| Site (cPanel docroot) | Stack | PHP | DB / user | Size | Moves? |
|---|---|---|---|---|---|
| `tokonew.kkisitb2.id` | CodeIgniter 3.1.11 | lsphp56 | smart_kopkar / kkisi | 329 MB | Yes |
| `kosipa` (kosipa.kkisitb2.id) | CodeIgniter 2.1.4 HMVC | lsphp56 | smart_kopkar / kkisi | 641 MB (1,024 upload-type files) | Yes |
| `gudang` (gudang.kkisitb2.id) | CodeIgniter (TOKO fork) | lsphp56 | smart_kopkar_gudang / Mugiwara | 214 MB (440) | Yes |
| `smartkkisi.kkisitb2.id` | Laravel 8 (mobile API, PPOB, IAK callback) | lsphp81 | smart_kopkar / kkisi | 8.9 GB: `storage/app` 2.1 GB, `storage/logs` 1.6 GB, `storage/debugbar` 1.1 GB, 2 × `app.zip` (927 MB + 2.3 GB), `vendor` 264 MB | Yes (logs, debugbar and zips archived, not deployed) |
| `dev.smartkkisi` | Laravel 8, `APP_ENV=live` | lsphp81 | **production** smart_kopkar / kkisi | 1.3 GB | Gate G6 |
| `gudangnew.kkisitb2.id` | empty (16 KB) | | | | No |
| `kkisitb2.id` (root) | company site (`wp-config.php` present) | | not in scope | | Stays on Niagahoster |

- The user crontab is empty. No scheduled jobs need moving. The legacy apps are synchronous (see `docs/legacy-reference/08-background-jobs.md`).
- Email for `kkisitb2.id` (`~/mail`) stays on Niagahoster. The SMTP host the apps use is gate G4.
- Earlier backups exist in `~/kkisi-backups` (smart_kopkar 6 Oct and 13 Oct 2026). They are too old for the migration.

## 5. DNS

Nameservers: `ns1/ns2.niagahoster.com`. `kkisitb2.id`, `tokonew`, `kosipa`, `gudang` and `smartkkisi` → 217.21.72.90. `smart` and `app` → 117.54.42.178.

## 6. Current consumers on .178

`genesis-web` (11 MySQL DSNs) and `kkisi-mobile-web` (2 DSNs) all point at `127.0.0.1:3307`, through `genesis-db-tunnel` and `kkisi-mobile-db-tunnel` → srv149:65002 → 127.0.0.1:3306. Existing Docker networks: `genesis-web`, `kkisi-internal`, `kkisi-mobile`.

## 7. Target capacity (.178)

32 vCPU and 23 GiB RAM, about 10 GiB of it available. The root LV has 211 GB free. **The VG `ubuntu-vg` has about 100 GiB unallocated**, enough for a dedicated DB LV. Ubuntu 22.04.2. No backup tooling is installed (restic/borg/rclone). The host also runs about 90 other containers, including other projects' production (`nadivo-prd-*`). The load average is around 6–7 on 32 cores.

## 8. Incident that triggered this work

Starting 10 Dec 06:42 UTC, every TCP connection from 117.54.42.178 to 217.21.72.0/24 times out, on all ports. The same IPs answer from other networks. The tunnels had restarted about 197 times. Login returned HTTP 500 (`[auth] unexpected_error`, not the designed 503). A Hostinger ticket is needed regardless of this migration.
