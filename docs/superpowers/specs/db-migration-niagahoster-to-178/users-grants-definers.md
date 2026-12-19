# Users, grants and definers

Goal: **every account on the source exists on the target with the same name, the same password, the same privileges at the same scope (global, database, table, column, routine), and the same host.** The one addition is a login twin on the Docker network.

## Rule

1. **Exact copy.** Recreate every source account `'user'@'host'` byte for byte, with `IDENTIFIED BY PASSWORD '<hash>'` and the same GRANTs. Hosts stay as on the source (`localhost`, `%.%.%.%`).
2. **Login twin.** Apps no longer connect over a local socket, so every account that logs in also gets `'user'@'10.250.10.%'`, with the same hash and the same GRANT lines. MariaDB matches the more specific host first, so `10.250.10.%` wins over `%.%.%.%`.
3. **Definers.** Every `DEFINER=` in the dump must resolve to an existing account:
   - `n1608204@localhost`: the cPanel main MySQL account, definer of 42 views. Recreate it with the source's privileges (ALL on `n1608204\_%`.*) and with `ACCOUNT LOCK`, because nobody logs in as it. Views do not need the account to be unlocked.
   - `n1608204_kkisi@%.%.%.%`: definer of 3 views, and on the source also a possible remote-login account. Copy it exactly. The target has no public DB port, so it is unreachable from outside either way. Locking it is optional hardening (OQ-4).
   - `root@localhost`: definer of the 10 procedures. Created by the image. Set `MARIADB_ROOT_HOST=localhost` so that no `root@'%'` exists.
   - Definers inside the 6 Next.js databases (expected: `n1608204_nxmviewdef@localhost` for `kkisi_member_view`, possibly `nxcddl`). The rule above already covers them because the `@localhost` accounts are kept. Confirm them from the dump in rehearsal 1.
4. **No widening, no new privileges** for existing accounts. The only new accounts allowed are the root password and the physical-backup account `kkisi_backup@localhost` (`RELOAD, PROCESS, LOCK TABLES, BINLOG MONITOR, SELECT, SHOW VIEW, EVENT, TRIGGER`). Both are documented here as additions. This follows the least-privilege rule in memory `production-db-changes-manual-only`.

## Host entries on the source

cPanel creates every user once for `localhost` and once for each Remote MySQL host: `%.%.%.%`, `117.54.42.178`, `117.54.42.184` and `34.101.195.90`. The grants are the same on each. Target mapping:

| Source host | Target | Reason |
|---|---|---|
| `localhost` | **copy** | Exact copy; definers resolve |
| `%.%.%.%` | **copy** for `n1608204_kkisi` (view definer). For the other users: copy too, to keep parity. They cannot be reached, because the target publishes no port | User requirement "access identical" |
| `117.54.42.178`, `117.54.42.184`, `34.101.195.90` | **not copied** | These only allowed the old remote access to srv149. On the target, apps connect from `10.250.10.%` |
| (new) `10.250.10.%` | **twin** of the login accounts | Docker network |

## Capture status (updated 19 Dec 2026)

| Accounts | Source | Status |
|---|---|---|
| `n1608204_kkisi@localhost`, `n1608204_Mugiwara@localhost` | grants-capture on srv149 | **Done 10 Dec.** Matches uapi (kkisi: 18 privileges on smart_kopkar; Mugiwara: ALL on gudang, 18 on toko). `~/kkisi-migration-private/grants-source-legacy-20261210.txt` (0600; contains hashes; outside the repo) |
| 11 `nx*` logins of genesis-web + 2 of kkisi-mobile (`nxmread`, `nxmauth`) | grants-capture on .178 through each app's own tunnel namespace (`--network container:<app>-netns`, image `kkisi-snap:php82`) | **Done 19 Dec, 13/13, 0 connect failures.** `~/kkisi-migration-private/kkisi-grants-nx-20261219.txt` (0600). The server copy was shredded |
| `nxbak`, `nxcddl`, `nxmviewdef`, `n1608204@localhost`, all `@%.%.%.%` rows | see below | Privileges known exactly from uapi; password hashes unknown |
| 10 procedures, 45 views + definers | cPanel per-DB download of smart_kopkar | **Done** |

**Correction (19 Dec 2026): production grants are database-level, not table-level.** Every captured account has exactly `GRANT USAGE ON *.*` plus one `GRANT <privs> ON <db>.*` line per database, with no per-account connection limit. The repo SQL describes the intended table-level design; cPanel applied it per database. All 15 captured accounts equal the uapi aggregate in [current-state.md §3](current-state.md#3-database-users-18-and-db-level-privileges-cpanel-view) line for line. Consequences:
- The target recreates database-level grants. They can be applied before the import, so the "table grants after import" ordering below only matters for accounts added later.
- Some writers are broader than designed (for example `nxpos`, `nxreg`, `nxinv` hold DELETE on all of `smart_kopkar`). The migration copies them **unchanged** (acceptance A4). Tightening them is a separate, owner-approved hardening step after go-live; it is possible only on the target, where we hold root.
- For the four non-login accounts, uapi is therefore an exact privilege source. `nxcddl`, `nxmviewdef` and `n1608204` are definers only: recreate them with the uapi privileges and `ACCOUNT LOCK` (a definer does not need a usable password). `nxbak` is not in any env file: recreate it locked as well and give it a new password only if the owner names a job that uses it. A Niagahoster ticket is no longer required for G1; it stays optional if the owner wants hash parity for these four.

## Documented additions on the target

| Account | Why | Grants |
|---|---|---|
| `kkisi_backup@localhost` | physical/logical backups | `RELOAD, PROCESS, LOCK TABLES, BINLOG MONITOR, SELECT, SHOW VIEW, EVENT, TRIGGER` |
| `n1608204_nxkloan@10.250.10.%` | KOSIPA loan decision writer (Option C of the loan-decision plan), **after GO #2 only** | column-level, [kosipa-loan-writer-178.sql](../../../migration/sql/kosipa-loan-writer-178.sql); proven 17/17 on the rehearsal server, [evidence](evidence/option-c/loan-writer-grants-rehearsal-2026-12-19.txt) |

## Accounts in scope (21)

| Account (source host) | Logs in from target | Twin `@10.250.10.%` | Notes |
|---|---|---|---|
| `n1608204_kkisi@localhost` | legacy-tokonew, legacy-kosipa, legacy-smartkkisi, legacy-dev-smartkkisi | yes | smart_kopkar, 18 privileges |
| `n1608204_kkisi@%.%.%.%` | (none) | n/a | View definer; copy exactly |
| `n1608204_Mugiwara@localhost` | legacy-gudang | yes | gudang ALL, toko 18 privileges |
| `n1608204_nxread`, `nxpos`, `nxreg`, `nxret`, `nxinv`, `nxprd`, `nxkmas`, `nxkreq`, `nxauth`, `nxcon`, `nxpss` @localhost | genesis-web | yes | Table-level grants per the repo SQL |
| `n1608204_nxmread`, `nxmauth` @localhost | kkisi-mobile-web | yes | |
| `n1608204_nxbak@localhost` | backup job (logical) | yes | Unchanged privileges |
| `n1608204_nxmviewdef@localhost`, `n1608204_nxcddl@localhost` | (none, definer/DDL) | no | Copy exactly |
| `n1608204@localhost` | (none) | no | `ACCOUNT LOCK` |
| `root@localhost` | admin via `docker exec` | no | Image-created |

If the cPanel `mysql.sql` contains any account not listed here, it gets copied too, and this table must be updated in rehearsal 1.

## How the exact grants are captured

The app users cannot read `mysql.*`, so no single login on the source can list everyone's grants. Use two independent sources and require them to agree.

1. **Primary: the cPanel full account backup (gate G1).** `uapi Backup fullbackup_to_homedir`, or cPanel → Backup → "Download a MySQL Database Backup". The archive's `mysql.sql` holds every cPanel MySQL user's `GRANT … IDENTIFIED BY PASSWORD` lines, including table-level grants. `mysql/<db>.sql` holds the root-level dumps, including procedure bodies. **Rehearsal 1 must prove** that the archive contains all 10 `CREATE DEFINER=root@localhost PROCEDURE` bodies and all 21 accounts. If it does not, fall back to a Niagahoster support ticket asking for a root-level `mariadb-dump --routines` of `n1608204_smart_kopkar`.
2. **Cross-check: each account reads its own grants.** [scripts/grants-capture.php](scripts/grants-capture.php) connects as each login account and runs `SHOW GRANTS` and `SHOW CREATE USER`. Legacy accounts run on srv149 from the CI/Laravel configs. Next.js accounts run on .178 from the env DSNs, once connectivity returns or through a temporary tunnel via the Mac. The output contains password hashes. **It is a secret file: 0600, kept outside the repo, deleted after sign-off.**
3. Compare 1 and 2 after normalizing whitespace and quoting. Any difference stops the migration.

## How they are recreated on the target

```sql
-- generated from mysql.sql; executed as root on kkisi-mariadb before the data import
CREATE USER 'n1608204_nxpos'@'localhost'   IDENTIFIED BY PASSWORD '*<hash>';
CREATE USER 'n1608204_nxpos'@'10.250.10.%' IDENTIFIED BY PASSWORD '*<hash>';
GRANT SELECT, INSERT ON `n1608204_smart_kopkar`.`db_salespayments` TO 'n1608204_nxpos'@'localhost';
GRANT SELECT, INSERT ON `n1608204_smart_kopkar`.`db_salespayments` TO 'n1608204_nxpos'@'10.250.10.%';
-- … one block per account, mechanically generated; no hand edits
```

Order: accounts and database-level grants → schema and data import → table/column-level grants. Table-level GRANT fails if the table does not exist yet. The import itself runs as root.

Verification ([verification.md](verification.md) §4): for every account, `SHOW GRANTS` on the target equals the source, with the host normalized for twins. Every account in the authentication plugin output uses `mysql_native_password` with an identical hash. A login test with each DSN succeeds from its container.
