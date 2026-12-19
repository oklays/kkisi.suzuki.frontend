# Evidence

| File | Collected | Method | Contents |
|---|---|---|---|
| `inventory-2026-12-10.json` | 10 Dec 2026, 14:59–15:05 WIB | `scripts/inventory.php` run on srv149 under ea-php82, connected as `n1608204_kkisi` (smart_kopkar) and `n1608204_Mugiwara` (gudang, toko). SELECT/SHOW statements only; the script was deleted afterwards | Server variables, own grants (password hash masked), tables with exact row counts, newest timestamps, zero-date counts, views/routines/definers |

Also collected in the same session (results are in [current-state.md](../current-state.md)):
- `uapi Mysql list_databases`, `list_users` and `get_privileges_on_database` (read-only cPanel API).
- Routine visibility check: `ROUTINE_DEFINITION` is NULL for all 10, `SHOW CREATE PROCEDURE` returns a NULL body, `mysql.proc` is denied (1142).
- View execution check, `LIMIT 1`: `v_trans_pinjaman`, `v_trans_penarikan_simpanan` and `v_matrix_toko` OK; `v_trans_simpanan_kas_new` hit the 15 s limit.
- `snapshot.php` test on `smart_kopkar_toko` and `smart_kopkar_gudang` (PHP 5.6 and 8.2 gave identical results).

`@@tx_read_only` printed 0 because MariaDB reports the session default there, not the open `READ ONLY` transaction. The scripts issue no writing statements.

## Rehearsal-1 inputs (10 Dec 2026)

| Item | Detail |
|---|---|
| `backup_docs/n1608204_smart_kopkar.sql.gz` (repo root, gitignored by `.gitignore:3`) | Downloaded by the owner via cPanel → "Download a MySQL Database Backup". 98,893,759 bytes, sha256 `30b89a800b06cf6b0105a6a71d8a3e5a404a599f3001a4c6c28e1652a6b32f0c`, `gzip -t` OK. Header: MariaDB dump 10.19, server 10.11.20, `SET NAMES utf8mb4`, `TIME_ZONE='+00:00'`. Footer: `Dump completed on 2026-12-10 15:53:19`. Contents: 283 `CREATE TABLE`, 45 views (42 `n1608204@localhost`, 3 `n1608204_kkisi@%.%.%.%`), **10 procedures with full bodies** (`x_proc_create_matrix` 152 lines, `x_proc_create_shu` 332 lines), 968 `INSERT` statements. The first line is the MariaDB ≥10.11.8 sandbox marker: restore it with a MariaDB client of 10.11.8 or later, never a MySQL client |
| Legacy grants | `~/kkisi-migration-private/grants-source-legacy-20261210.txt` on the operator Mac (0600, hashes, never committed) |

This dump is a **rehearsal** input only. It was taken while the apps were live, so it is not the final as-of copy.

Cutover evidence goes to `cutover/` (see verification.md, Acceptance). Never commit password hashes, DSNs or dumps.
