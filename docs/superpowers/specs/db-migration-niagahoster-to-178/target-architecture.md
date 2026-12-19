# Target architecture on .178

## Overview

```mermaid
flowchart LR
  subgraph internet
    U[Users / mobile app / IAK callbacks]
  end
  subgraph h178[117.54.42.178]
    NGX[host nginx :443<br/>smart, app, tokonew, kosipa, gudang, smartkkisi, dev.smartkkisi]
    subgraph net[docker network kkisi-db 10.250.10.0/24 - internal]
      DB[(kkisi-mariadb<br/>mariadb:10.11 pinned)]
      GW[genesis-web]
      MW[kkisi-mobile-web]
      TK[legacy-tokonew<br/>php 5.6 apache]
      KS[legacy-kosipa<br/>php 5.6 apache]
      GD[legacy-gudang<br/>php 5.6 apache]
      SK[legacy-smartkkisi<br/>php 8.1]
    end
    BK[kkisi-db-backup<br/>nightly + binlog]
    LV[/LV kkisi-db 60 GiB<br/>/srv/kkisi-db/]
  end
  OFF[(offsite encrypted backups)]
  U --> NGX --> GW & MW & TK & KS & GD & SK
  GW & MW & TK & KS & GD & SK --> DB
  DB --- LV
  BK --> DB
  BK --> OFF
```

- **No database port is published, not even on localhost.** The DB is reachable only on the internal `kkisi-db` network. Admin access goes through `docker exec -it kkisi-mariadb mariadb` over SSH on port 1980. Legacy containers that call IAK, SMTP or SMS also join a second, non-internal network for outbound traffic.
- The two `*-db-tunnel` containers and the srv149 dependency are retired after cutover.

## Database container

| Item | Value | Reason |
|---|---|---|
| Image | `mariadb:10.11.x`, pinned by digest, patch ≥ 10.11.20 | Same engine line as the source, so `mysqldump` semantics, collations and the optimizer match. LTS until Feb 2028 |
| Data | `/srv/kkisi-db/data` on a **new LV `ubuntu-vg/kkisi-db` (60 GiB, xfs or ext4)** | Isolated from the shared root LV, which ~90 other containers fill. Room for 50× the current data, binlogs and local backups |
| Binlogs | `/srv/kkisi-db/binlog` (same LV, separate directory) | Point-in-time recovery |
| Local backups | `/srv/kkisi-db/backup` | Before offsite shipping |
| Limits | `mem_limit: 6g`, `cpus: 4`, `ulimits nofile 65535` | Protects the other workloads on the host and is protected by them |
| Config | [scripts/my.cnf](scripts/my.cnf) | Behaviour identical to the source |
| Compose | [scripts/compose.db.yml](scripts/compose.db.yml) | Separate project `/opt/apps/kkisi-db`, independent of app releases |
| Restart | `unless-stopped`, healthcheck `healthcheck.sh --connect --innodb_initialized` | |
| Time zone | `TZ=Asia/Jakarta` | `NOW()` equals WIB, as the source's `SYSTEM=WIB` does |

### Behaviour parity (my.cnf)

Identical to the source: `sql_mode=NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION`, `character-set-server=latin1`, `collation-server=latin1_swedish_ci`, `default-time-zone=SYSTEM`, `explicit_defaults_for_timestamp=1`, `lower_case_table_names=0`, `max_allowed_packet=256M`, `event_scheduler=OFF`.

Deliberately different, with no effect on app semantics:
- `log_bin` ON, `binlog_format=ROW`, 7-day expiry, `server_id=178`. Used for point-in-time recovery.
- `innodb_buffer_pool_size=3G`. The whole dataset (~1.2 GB) stays in memory. The shared host's value is unknown.
- `skip_name_resolve=ON`. Accounts use IP patterns, so no DNS lookups happen on connect.

## Networking and accounts

- Network `kkisi-db`: bridge, `internal: true`, subnet `10.250.10.0/24`. This does not overlap any existing bridge (172.17–172.31.x, 192.168.0–31.x), WireGuard (10.88.0.0/24) or static routes (10.19.20.0/24, 10.20.21.0/24).
- Each cPanel account `'user'@'localhost'` becomes `'user'@'10.250.10.%'`. Name, password hash and privileges stay identical. Details: [users-grants-definers.md](users-grants-definers.md).
- `genesis-web` shares the network namespace of `genesis-web-netns`. Connect **`genesis-web-netns`** to `kkisi-db`, then change every DSN host from `127.0.0.1:3307` to `kkisi-mariadb:3306`. Nothing else in the DSN changes. Do the same for `kkisi-mobile-netns`.
- Legacy containers join `kkisi-db` and an app-facing network. In their CI `database.php` / Laravel `.env`, only `hostname` changes, from `localhost` to `kkisi-mariadb`.

## Legacy application containers

| Container | Base | Docroot | Writable mounts |
|---|---|---|---|
| `legacy-tokonew` | `php:5.6-apache` + mysqli, gd, mbstring, zip, curl (archived Debian repos) | copy of `public_html/tokonew.kkisitb2.id` | `uploads/`, `application/cache`, `application/logs` |
| `legacy-kosipa` | same | copy of `public_html/kosipa` | upload folders, cache, logs |
| `legacy-gudang` | same | copy of `public_html/gudang` | uploads, cache, logs |
| `legacy-smartkkisi` | `php:8.1-apache` (Laravel 8) | copy of `public_html/smartkkisi.kkisitb2.id` without `storage/logs`, `storage/debugbar`, `*.zip` | `storage/app`, `storage/framework`, `bootstrap/cache` |
| `legacy-dev-smartkkisi` | same | gate G6 | |

- The source is copied **from the server**, not from the repo, because server and repo differ (`Reports_model.php`, for example). Every file gets a sha256 manifest at both ends.
- Each container gets the PHP extensions and `php.ini` values read from the source. Run `php -m` and `php -i` under lsphp56/lsphp81 during rehearsal 1.
- PHP 5.6 is end-of-life. Moving it changes nothing about that risk, and containers isolate it better than shared hosting does. Retiring it belongs to the Next.js programme and is not part of this migration.
- Host nginx gets one server block per subdomain with TLS from certbot (HTTP-01 after the DNS switch, or DNS-01 before it). Upload limits and timeouts are copied from the cPanel vhost.

## Backups and recovery

| Layer | Schedule | Retention | Tool |
|---|---|---|---|
| Physical full | nightly 01:00 WIB | 7 local, 30 offsite | `mariadb-backup --backup` + `--prepare` |
| Logical per DB (with `--routines --events --triggers`) | nightly 01:30 WIB | 14 local, 90 offsite | `mariadb-dump --single-transaction` as a dedicated backup account |
| Binlog | rotated hourly, shipped every 15 min | 7 days | `mariadb-binlog` copy |
| Offsite | after each job | as above | `restic` (encrypted) to a destination the owner picks: the GCP server 34.101.195.90 or a bucket |
| Restore test | weekly, automated | | restore into a scratch container and run [scripts/snapshot.php](scripts/snapshot.php) row counts |

RPO is 15 minutes (binlog shipping) and RTO is about 1 hour (physical restore). The source today has no backups we control apart from occasional manual dumps.

## Monitoring

- Alert when the `kkisi-mariadb` healthcheck fails, when `/health/ready` on genesis-web returns non-200 for more than 2 minutes, when the LV is more than 70% full, or when the backup job fails or is older than 26 h.
- Slow query log at `long_query_time=2`, rotated.
- The channel (Telegram, email) is the owner's choice. See decisions-risks.md, OQ-3.
