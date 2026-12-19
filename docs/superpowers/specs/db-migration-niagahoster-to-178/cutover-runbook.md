# Cutover runbook

Times are WIB. "Operator" is whoever runs the commands; "owner" approves the gates. Every step logs to `/opt/apps/kkisi-db/cutover/<date>/run.log` on .178. Secrets never enter the log, the repo or chat.

## Phase 0: gates (owner), before anything else

G1–G7 from the [README](README.md#gates-owner-actions). Also needed: a Hostinger ticket about the 217.21.72.0/24 block (separate from this migration, but rehearsal transfers depend on it or on the Mac relay).

## Phase 1: build the target (no production data, no downtime)

1. `lvcreate -L 60G -n kkisi-db ubuntu-vg`, format it, mount it at `/srv/kkisi-db` via fstab, create `data/ binlog/ backup/` owned by uid 999.
2. `/opt/apps/kkisi-db/`: `compose.yml` ([draft](scripts/compose.db.yml), pin the image digest), `conf.d/zz-kkisi.cnf` ([my.cnf](scripts/my.cnf)), `secrets/root_password` (0600).
3. `docker compose up -d`, then check §5 of [verification.md](verification.md) (server behaviour) on the empty server.
4. Build the legacy images (`legacy-php56`, `legacy-php81`) with the extensions found by `php -m` under lsphp56/lsphp81 on srv149. Copy `php.ini` limits.
5. Prepare host nginx vhosts for `tokonew`, `kosipa`, `gudang`, `smartkkisi`, `dev.smartkkisi` (disabled), with TLS via DNS-01 or HTTP-01 later.
6. Install `restic`, the backup scripts and the systemd timers (disabled until cutover).

## Phase 2: rehearsal 1 (T‑7 days, full, no downtime)

1. Trigger the cPanel full backup (G1). Copy it to .178 (direct, or relayed through the Mac with sha256 at each hop). Extract `mysql.sql` and `mysql/*.sql`.
2. **Prove the backup is complete:** 10 `CREATE DEFINER=`root`@`localhost` PROCEDURE` blocks, 45 views, all 9 databases, all 21 accounts. If anything is missing → fallback in [users-grants-definers.md](users-grants-definers.md).
3. Generate `accounts.sql` (exact copies + twins) and `table-grants.sql` mechanically from `mysql.sql`. Cross-check with `grants-capture.php`.
4. Restore into a **rehearsal** container (`kkisi-mariadb-rh`, separate datadir, same config).
5. Run `snapshot.php` on the source (live, so expect differences in hot tables) and on the rehearsal target. Every table that did not change during the window must be IDENTICAL. Investigate every other difference until it is explained by live writes.
6. Inventory the 6 Next.js DBs here (objects, definers), because it was not possible during the audit.
7. Copy the legacy docroots (rsync from srv149 over SSH, excluding `storage/logs`, `storage/debugbar`, `*.zip`) with sha256 manifests. Start the legacy containers against `kkisi-mariadb-rh` on test hostnames (`/etc/hosts` or `curl --resolve`) and run the read-only smoke tests.
8. Write down: duration of each step, problems, fixes. Update this runbook.

## Phase 3: rehearsal 2 (T‑3 days, timed dress rehearsal)

Repeat steps C3–C9 below against `kkisi-mariadb-rh` using **app-user dumps**, exactly as on the night, with a stopwatch. The window plan below must fit with 50% margin. Tear the rehearsal container down afterwards.

## Phase 4: T‑48 h

- DNS TTL 300 s for the five legacy subdomains (G5).
- Announce the maintenance window to cashiers, the KOSIPA office, Gudang and members (mobile banner).
- Code and schema freeze on srv149 and .178 until sign-off.
- IAK whitelist (G3) and SMTP (G4) confirmed.
- Incremental rsync of the legacy docroots and uploads to .178, so the final sync is small.

## Phase 5: cutover night (example Saturday 22:00 → Sunday 02:00, outside month-end payroll)

| Step | Time | Action | Exit criterion |
|---|---|---|---|
| C1 | 21:45 | Disable new PPOB purchases (mobile menu / config). Wait until no PPOB transaction is pending | 0 pending rows |
| C2 | 22:00 | **Maintenance ON for every writer.** srv149: `.htaccess` 503 page on tokonew, kosipa, gudang, smartkkisi, dev.smartkkisi (allow the operator IP). .178: stop `genesis-web` and `kkisi-mobile-web`, or put them in maintenance mode | Every site returns 503 to the public |
| C3 | 22:05 | Snapshot A (9 DBs). Wait 5 min. Snapshot B. `compare.py A B` | IDENTICAL ×9 (freeze proven). **If not: find the writer, stop it, repeat** |
| C4 | 22:15 | As-of certificate from B (verification §1.5), signed | Signed |
| C5 | 22:20 | Check routine metadata (`LAST_ALTERED`) unchanged since rehearsal 1; per-user grants unchanged (uapi + grants-capture) | Unchanged. If changed: take a new cPanel DB backup for that object |
| C6 | 22:25 | Legacy DBs: dump **as the app user** on srv149. Next.js DBs: dump as their `nx*` account from .178 through the app tunnel with `--skip-events` (console also `--skip-triggers`); the owner downloads `kkisi_console` and `kkisi_member_view` from cPanel for triggers and views (rehearsal 2, R2-1). Options for the legacy dumps: `mariadb-dump --single-transaction --quick --hex-blob --no-tablespaces --skip-routines --triggers --events --default-character-set=utf8mb4 <db> \| gzip`. Credentials come from a temporary 0600 defaults file generated from the app config and deleted immediately after. sha256 each file | 9 files plus sha256 |
| C7 | 22:40 | Final rsync of uploads. Transfer the dumps **directly srv149 → .178** (`ssh -A` to .178, `scp -P 65002` with the srv149 host keys pinned; rehearsal 2: 12 s). The Mac relay is a fallback only (rehearsal 2: >15 min). sha256 at both ends | Hashes match |
| C8 | 22:55 | [restore-target.sh](scripts/restore-target.sh) into a fresh `kkisi-mariadb` (empty datadir; rehearsal 2: 86 s) → `accounts.sql` → create 9 databases with the source charset/collation → import the 9 dumps → import the 10 procedures from the rehearsal root dump (as root, original `DEFINER`) → `table-grants.sql` → `FLUSH PRIVILEGES` | No errors, no warnings except known zero-date warnings |
| C9 | 23:30 | Snapshot T, `compare.py B T` ×9; procedures, views, grants and server checks (verification §2–5) | **All pass → GO #1** |
| C10 | 23:50 | .178: connect `genesis-web-netns` and `kkisi-mobile-netns` to `kkisi-db`; apply the **complete** env switch in [§ Env switch](#env-switch-c10) (DSN hosts alone are not enough: genesis-web refuses to start); stop and disable both `*-db-tunnel` containers; restart the apps. Start the legacy containers (CI/Laravel configs: only `hostname` changes; Apache `MaxRequestWorkers` capped per § Env switch) | `/health/ready` 200; startup log shows `provider=self-managed server=kkisi-mariadb:3306`; legacy pages load via `curl --resolve` |
| C11 | 00:10 | DNS: A records of tokonew, kosipa, gudang, smartkkisi, dev.smartkkisi → 117.54.42.178. Issue certs. **srv149 stays 503 permanently** (stale DNS caches must not write to the old DB) | `dig` from 3 resolvers shows .178 |
| C12 | 00:30 | Smoke tests (verification §6), including one real POS sale and one PPOB inquiry | All pass → **GO #2: open** |
| C13 | 01:00 | Enable the backup timers; run the first backup at once and verify it. Re-enable PPOB purchases. Maintenance OFF on .178 | Backup ok |
| C14 | 01:30 | Announce. The operator stays on watch for 1 hour (verification §7) | |

## Env switch (C10)

Cross-checked against the code on 19 Dec 2026. Write the new env as a candidate file first (0600), validate it with the candidate smoke of the release procedure, then swap. Keep the old file for rollback. Never print values.

**genesis-web** (`/opt/apps/genesis.web/.env.production`), for each prefix `LEGACY_DB`, `AUTH_DB`, `CONSOLE_DB`:

| Variable | Before (tunnel) | After |
|---|---|---|
| `<P>_TRANSPORT` | `ssh-tunnel` | `direct` |
| `<P>_HOST` / `<P>_PORT` | `127.0.0.1` / `3307` | `kkisi-mariadb` / `3306` |
| `<P>_SERVER_HOSTNAME` / `<P>_SERVER_PORT` | `srv149.niagahoster.com` / `3306` | `kkisi-mariadb` / `3306` (needs `hostname: kkisi-mariadb` in compose; `@@hostname` is otherwise the container id) |
| `ALLOW_REMOTE_<P>` | unset | `true` |
| `<P>_TLS` | unset | `disabled-acknowledged` (internal Docker network with no route outside; TLS on the DB is a later hardening item) |

Plus:
- Every `DATABASE_URL*` DSN: host `127.0.0.1:3307` → `kkisi-mariadb:3306`. User, password, database and query string unchanged. This covers `DATABASE_URL_PSS` too: since 19 Dec 2026 the PSS config accepts the self-managed host, before that it only accepted `127.0.0.1:3307` and the Simpanan Wajib link would have stopped.
- `LEGACY_DB_PROVIDER=self-managed` (new, code from 19 Dec 2026). It requires `direct` and a non-Niagahoster server hostname, lifts the budget ceiling from 12 to 40, and counts the KOSIPA and purchase writer pools in the budget. Set `LEGACY_DB_CONNECTION_BUDGET` to the startup log's sum plus headroom (e.g. 24). On `niagahoster` those pools are only reported as `uncounted_pool=`.
- Compose: `web` in both apps has `depends_on: db-tunnel (service_healthy)` and `netns` is only on its own networks. Start both stacks with the override `docker-compose.selfdb.yml` ([genesis](../../../../deploy/genesis/docker-compose.selfdb.yml), [mobile](../../../../deploy/mobile_kkisi/docker-compose.selfdb.yml)): netns joins `kkisi-db`, the tunnel moves to the `niagahoster-tunnel` profile and `web` waits only for netns. `docker compose config` of base + intake + selfdb was checked on 19 Dec 2026. Joining a network recreates netns, so this is a short restart of each app inside the maintenance window. The tunnel's `${TUNNEL_SSH_*}` variables stay in the compose `.env` (interpolation still needs them); rollback = drop the override and restore the old env.

**kkisi-mobile-web** (`/opt/apps/kkisi-mobile/.env.production`): only the DSN host changes. Its config refuses loopback other than 127.0.0.1 and accepts any other host.

**Legacy PHP containers:** `max_connections=400` is shared. Cap Apache so the sum stays well below it: `MaxRequestWorkers` 40 each for tokonew, kosipa, gudang, 60 for smartkkisi (180) plus genesis-web's budget (≤ 40) plus the mobile app and backups. Check the cPanel/LiteSpeed process limit of the account during rehearsal 2 and use it if it is lower.

## Rollback

| Situation | Action | Data impact |
|---|---|---|
| Before GO #1 (C3–C9 fail) | Keep srv149 as primary: remove the 503 pages, restart the .178 apps on the old DSNs (needs working srv149 connectivity) | None. The source was never written to after the freeze |
| Between GO #1 and GO #2 | Same as above, plus DNS back to 217.21.72.90 if C11 ran | None, as long as nobody wrote to the target: check with a snapshot T2 = T |
| After GO #2 with real writes | **Reverse migration**: freeze .178, dump the target, import over the source DBs, verify with the same scripts, switch back. Decide within 24 h. After that, fix forward only | Writes are carried back through the dump |

The source DBs on srv149 are **not** dropped until 14 days after go-live and a written sign-off. After that: a final cPanel backup goes to offsite archive, and then the DBs and sites can be removed (separate owner decision).
