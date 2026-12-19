# Rehearsal 2 report: 19 December 2026

**Database part: PASS.** Timed dress rehearsal of runbook steps C6–C9 with the method of the cutover night (app-user dumps, not cPanel downloads), restored into the **production target** `kkisi-mariadb` on its own LV, not into the rehearsal container. Source stayed live (no freeze), so hot tables differ on purpose. **Legacy apps part: in progress**; the KOSIPA source is copied and verified, its PHP 5.6 image is blocked (see L-3). Owner approvals for Phase 1 and rehearsal 2: 19 Dec 2026.

## Result

| Check | Result |
|---|---|
| Tables (9 DBs) | **504: 499 byte-identical, 5 live writes after the dump** (`db_items`, `db_sales`, `db_salesitems`, `db_salespayments`, `auth_session`), **0 unexplained** ([classify-diff.py](scripts/classify-diff.py), [evidence](evidence/rehearsal-2/compare-and-restore.txt)) |
| Procedures | 10/10, definer `root@localhost`, bodies present. `LAST_ALTERED` on the source still 2024-12-29, so the 10 Dec cPanel bodies are current |
| Triggers / views | 6/6 / 73/73 execute, 0 errors |
| Accounts | 35 accounts from [gen-accounts.py](scripts/gen-accounts.py): 15 login accounts + twins `@10.250.10.%` + `n1608204_kkisi@%.%.%.%` + 4 locked definers. **13/13 production DSNs log in with their production passwords**; negative test `nxread` INSERT → 1142 |
| Restore | 86 s, 0 errors, warnings identical to rehearsal 1 (346 × 1265 ENUM `''`, 15 × 1906 generated columns) |
| Window | dumps 41 s + direct transfer 12 s + restore 86 s + snapshots ~90 s ≈ **4 min** for C6–C9 (runbook budget: 75 min) |

Timings: [evidence/rehearsal-2/timings.txt](evidence/rehearsal-2/timings.txt).

## Findings and runbook changes

| # | Finding | Change |
|---|---|---|
| R2-1 | The Next.js app users have no `EVENT`, `TRIGGER` or `SHOW VIEW`. `mariadb-dump` aborts on `SHOW EVENTS`, cannot dump the 6 console triggers and cannot dump any of the 28 `kkisi_member_view` views | Next.js DBs: `--skip-events`; console: `--skip-triggers` + triggers from the cPanel dump ([extract-objects.py](scripts/extract-objects.py)); member_view: cPanel dump (views only, no data). At cutover the owner downloads `kkisi_console` and `kkisi_member_view` from cPanel during the freeze (seconds) |
| R2-2 | The Mac relay is far too slow (about 120 KB/s up) | **C7 uses the direct path** srv149 → .178: `ssh -A` to .178 and `scp -P 65002` with the srv149 host keys pinned from the Mac (`UserKnownHostsFile`, no `HostKeyAlias`). 12 s for 100 MB |
| R2-3 | An extractor that read the 1 GB dump into memory was OOM-killed on .178 (only that process; every container stayed healthy) | Every tool that reads a dump streams it. Do not run memory-hungry one-offs on the shared host |
| R2-4 | All DB default charsets confirmed `latin1 / latin1_swedish_ci` through each account (closes rehearsal 1 F-5) | `restore-target.sh` creates the 9 DBs with it |
| R2-5 | Writing `--init-command` into a shell variable broke the client call | [restore-target.sh](scripts/restore-target.sh) uses a function; it refuses a non-empty target |
| L-1 | KOSIPA `.htaccess` holds two LiteSpeed-only lines: `SetHandler application/x-lsphp56` (Apache with mod_php would not execute PHP) and `Timeout 300000` (Apache answers 500) | The source copy stays byte-identical; the container mounts [htaccess.apache](../../../../deploy/legacy/kosipa/htaccess.apache) (same rewrite rules) and sets `Timeout` in [apache-kkisi.conf](../../../../deploy/legacy/php56/apache-kkisi.conf) |
| L-2 | KOSIPA builds `base_url` from `$_SERVER['HTTPS']`. Behind the host nginx it would emit `http://` URLs | `SetEnvIf X-Forwarded-Proto https HTTPS=on` in the image |
| L-3 | `php:5.6-apache` is Debian stretch; the archive signing keys have expired (`EXPKEYSIG`), so apt refuses the packages that gd, intl, mcrypt and soap need. An unauthenticated install was blocked and needs an owner decision | **Open.** Options in the session summary of 19 Dec |

## State left on .178

- `kkisi-mariadb` (production target, `/opt/apps/kkisi-db`, LV `/srv/kkisi-db`) holds **production data as of 19 Dec 17:43 WIB** and the 35 accounts plus `kkisi_verify@10.250.10.%`. No app uses it. Runbook C8 restores into an **empty** datadir: before the cutover night, stop it, empty `/srv/kkisi-db/data` and `/srv/kkisi-db/binlog`, start it again and recreate `/root/.my.cnf`.
- Working files in `/root/kkisi-r2` (0700): dumps, `accounts.sql` (hashes), snapshots, `verify.pw`. Delete after the legacy smoke tests.
- `/opt/apps/kkisi-legacy/kosipa/src`: KOSIPA source copy (sha256 manifest identical to srv149), `kosipa/config/database.php` (only `hostname` changed, 0640 root:www-data).
- `kkisi-mariadb-rh` (rehearsal 1, data of 10 Dec) is no longer needed; remove with `docker compose down -v` in `/opt/apps/kkisi-db-rh` and delete its `dumps/`.

## Update 19 Dec 2026, night: L-3 resolved

The PHP 5.6 image builds with owner option 1 (gpgv-verified stretch Release files, see `deploy/legacy/php56/stretch-apt-verified.sh`). Two build fixes: `gmp.h` symlink (Debian multiarch) and `o+rx` on the copied docroot (cPanel 0750 with group nobody). Legacy KOSIPA on .178 matches srv149 request for request (same codes, same page sizes, same existing notices): [evidence/rehearsal-2/kosipa-legacy-smoke.txt](evidence/rehearsal-2/kosipa-legacy-smoke.txt). `legacy-kosipa` runs only on the internal network `kkisi-db` with no published port until go-live.

