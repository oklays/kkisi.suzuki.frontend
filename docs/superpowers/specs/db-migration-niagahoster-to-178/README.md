# Database migration: Niagahoster srv149 → Docker on .178

Audit date: **10 December 2026, 14:30–15:20 WIB.** This is a brownfield discovery, the target design and a cutover plan. **Nothing has been migrated or changed.** All production reads used SELECT/SHOW statements only, connected as the apps' own users. The scripts were deleted from srv149 after each run.

**Readiness: NOT READY TO CUT OVER. The design is ready. Gates G2–G7 are open and need the owner; G1 is partly closed.** The 10 stored procedures (including `x_proc_create_matrix`, the payroll generator) are owned by `root@localhost`, and **no application user can read their bodies**. A normal `mariadb-dump` would silently produce empty procedures.

**Update 10 Dec 2026, 16:00 WIB:** the owner downloaded cPanel → "Download a MySQL Database Backup" for `n1608204_smart_kopkar` (dump completed 15:53:19 WIB; sha256 `30b89a80…a6b32f0c`). It **contains all 10 procedure bodies**, 283 tables and 45 views with their original definers. Legacy-user grants were captured. A full account backup was **not** run, because only about 6.4 GB of the 25 GB quota is free and a full backup could fill it and stop production DB writes. Remaining parts of G1: grants for the 16 `nx*`/definer accounts (see users-grants-definers.md).

**Update 19 Dec 2026:** connectivity .178 → srv149 is back (G7 no longer blocks). Grants of all 13 `nx*` login accounts captured (database-level, equal to uapi), so G1 no longer needs a Niagahoster ticket. Cross-check against the code found 7 gaps that would have stopped genesis-web or the Simpanan Wajib link after cutover; all are fixed in code, compose or runbook. The KOSIPA loan-decision writer (Option C of the 19 Dec loan plan) is proven on the rehearsal server. See [option-c-kosipa-loan-decision.md](option-c-kosipa-loan-decision.md). Still open: `kkisi_auth` dump, rehearsal 2, G2–G6.

**Update 19 Dec 2026, evening:** Phase 1 built (LV `/srv/kkisi-db`, `kkisi-mariadb` on `kkisi-db`). Rehearsal 2 database part PASS: 499/504 tables identical, 5 live writes, 0 unexplained, 13/13 DSNs log in, C6–C9 in about 4 minutes. KOSIPA legacy source copied (14,362 files identical); its PHP 5.6 image waits for an owner decision (L-3). See [REHEARSAL-2-REPORT.md](REHEARSAL-2-REPORT.md).

**Update 19 Dec 2026, night:** the legacy PHP 5.6 image builds with owner option 1 (`deploy/legacy/php56/stretch-apt-verified.sh`: gpgv checks the expired-key stretch signatures against an allowlist of fingerprints, then apt's cached Release files must be byte-identical to the verified ones). Legacy KOSIPA on .178 matches srv149 (evidence/rehearsal-2/kosipa-legacy-smoke.txt). The code for the provider switch is committed and deployed; production is unchanged (`LEGACY_DB_PROVIDER` unset = niagahoster). **The cutover was not started:** G5 is not in effect (TTL 14400 on the authoritative servers). Starting the freeze now would send cached clients to the frozen srv149 for up to 4 h, including KOSIPA staff. Next window: at least 4 h after the TTL of all five names reads 300 on ns1/ns2.niagahoster.com, preferably 48 h as planned.

## Why now

On 10 Dec 2026 at 06:42 UTC (13:42 WIB), .178 lost all TCP connectivity to Hostinger/Niagahoster's 217.21.72.0/24. The SSH tunnels died, smart.kkisitb2.id login failed and app.kkisitb2.id could not load member data. The Next.js apps reach their only database across the public internet over one SSH tunnel. That link is a single point of failure. Moving the database next to the apps removes it.

## Recommendation (summary)

| # | Decision | Choice |
|---|---|---|
| D-01 | Engine | **MariaDB 10.11 LTS** in Docker, same major/minor as the source (10.11.20). Not MySQL 8, not MariaDB 11. |
| D-02 | Names and accounts | **Keep every DB name, user name, password (by hash) and privilege identical.** The only intentional change is the account host (`localhost` → the private Docker DB network). |
| D-03 | Server behaviour | Copy source `sql_mode`, charset/collation defaults, time zone (WIB), `explicit_defaults_for_timestamp`, `lower_case_table_names`, packet size. Add binary logging for backups only. |
| D-04 | Legacy apps | **Move TOKO (tokonew), KOSIPA, Gudang, smartkkisi (+ dev) to .178 in the same cutover.** Do not leave PHP on Niagahoster talking to a remote DB. |
| D-05 | Cutover method | **Write freeze → root-level final dump → restore → byte-level verification → DNS switch.** Live replication is impossible: the source has `log_bin=OFF` and is shared hosting. |
| D-06 | Placement on .178 | Dedicated LVM volume, memory/CPU limits, no public port, private Docker network, offsite encrypted backups, alerting. |
| D-07 | Rollback | Niagahoster stays frozen and untouched until sign-off. Its sites stay in 503 so it can never take a write again (no split brain). |

Details and alternatives: [decisions-risks.md](decisions-risks.md).

## Scope found (nothing may be left behind)

| Item | Count / size | Notes |
|---|---|---|
| Databases | **9** | 3 legacy (`smart_kopkar` 1,064 MiB, `smart_kopkar_gudang` 79 MiB, `smart_kopkar_toko` 22.5 MiB) + 6 Next.js (`kkisi_auth`, `kkisi_console`, `kkisi_member_auth`, `kkisi_member_view`, `kkisi_pss`, `kosipa_ledger`, under 1 MiB each) |
| Database users | **18** cPanel users + **3 definer accounts** (`n1608204@localhost`, `n1608204_kkisi@%.%.%.%`, `root@localhost`) | Grants are table-level for the Next.js writers |
| `smart_kopkar` objects | 283 tables (all InnoDB), 45 views, 10 procedures, 0 triggers, 0 events, 3 FKs | **3,836,349 rows** at 14:59:40 WIB |
| Apps writing today | TOKO legacy POS, KOSIPA, Gudang, smartkkisi mobile API + IAK callbacks, Next.js smart + app | Last writes 14:57–14:59 WIB on the audit day |
| Files | tokonew 329 MB, kosipa 641 MB, gudang 214 MB, smartkkisi 8.9 GB (2.1 GB uploads), dev.smartkkisi 1.3 GB | Uploads must move with the apps |

## Gates (owner actions)

| Gate | What | Why it blocks |
|---|---|---|
| **G1** | **DONE except the optional hash parity.** Procedure bodies (cPanel per-DB download), legacy users (10 Dec), 13 `nx*` login users (19 Dec). `nxbak`, `nxcddl`, `nxmviewdef`, `n1608204@localhost`: exact privileges from uapi, recreated locked (see users-grants-definers.md). **Do not run a full account backup**: the quota is 6.4 GB short of headroom | Every account must be recreated exactly |
| **G2** | **Approved 19 Dec 2026 ("now"), held:** see G5. Approve the maintenance window (about 3 h, night, not near month-end payroll matrix generation) | The write freeze is the only way to guarantee a 100% exact copy |
| **G3** | **Done 19 Dec 2026:** the owner confirmed 117.54.42.178 is on the IAK whitelist. Confirm with IAK whether production API calls are IP-whitelisted; if yes, add 117.54.42.178 before cutover | PPOB purchases would fail after the move |
| **G4** | Find out which SMTP and SMS hosts the legacy apps use; if it is Niagahoster mail, test from .178 | .178 cannot reach 217.21.72.0/24 at the moment |
| **G5** | **Open (checked 19 Dec 2026, 19:10 WIB):** the authoritative ns1/ns2.niagahoster.com still serve TTL 14400 for all five names, zone serial 2026120102 (last change 1 Dec). The owner reported the TTL changed except `kosipa` and `smartkkisi`; that change is not in the live zone. KOSIPA and smartkkisi use the same database, so they must move in the same window (a remote DB from srv149 to .178 was rejected: WAN single point of failure, MariaDB exposed). Lower DNS TTL for `tokonew`, `kosipa`, `gudang`, `smartkkisi`, `dev.smartkkisi` to 300 s, **48 h before** cutover | Stale DNS would send users to the old, frozen host |
| **G6** | Decide on `dev.smartkkisi`: today it runs with `APP_ENV=live` against the **production** DB | Migrating it unchanged keeps that risk |
| **G7** | **Resolved 19 Dec 2026:** .178 reaches srv149 again on 65002/3306/443. Keep the Mac relay as fallback | Transfer path |

## Rehearsal 1 (10 Dec 2026, 16:50–17:15 WIB): PASS

8 of 9 DBs restored into `kkisi-mariadb-rh` on .178 (MariaDB 10.11.20, the same patch as the source). 0 errors. 261/283, 45/48 and **155/155** tables byte-identical; every other difference is explained by live writes after the dump. Procedures 10/10, views 73/73 executing, triggers 6/6. See [REHEARSAL-1-REPORT.md](REHEARSAL-1-REPORT.md). Open items: the `kkisi_auth` dump and the `nx*` grants.

## Security finding (10 Dec 2026)

cPanel → Remote MySQL contains the host `%.%.%.%`, plus `117.54.42.178`, `117.54.42.184` and `34.101.195.90`. **Port 3306 on srv149 (217.21.72.51) is reachable from the internet.** cPanel mirrors every MySQL user onto every remote host. So all 18 users, including `n1608204_kkisi` with near-full rights on `smart_kopkar`, accept password logins from any IPv4 address. **Do not just delete `%.%.%.%`.** `n1608204_kkisi@%.%.%.%` is the definer of 3 views (`v_trans_pinjaman`, `v_trans_penarikan_simpanan`, `v_trans_simpanan_kas_new`). Removing the host drops that account, and those views (used by KOSIPA) fail with error 1449. The migration ends this exposure, because the target has no public DB port. If it must be closed earlier, first re-create those 3 views with `DEFINER=n1608204@localhost` (an owner-approved production change).

## Documents

| Document | Contents |
|---|---|
| [current-state.md](current-state.md) | Verified inventory: databases, objects, server variables, users, apps, files, DNS, integrations, .178 capacity |
| [target-architecture.md](target-architecture.md) | Docker MariaDB design, config, networking, volume, legacy app containers, backups, monitoring |
| [users-grants-definers.md](users-grants-definers.md) | All 21 accounts, how exact grants are captured and recreated, host mapping |
| [cutover-runbook.md](cutover-runbook.md) | Phases 0–6: build, rehearsals, T‑48 h, cutover minute by minute, go/no-go, rollback |
| [verification.md](verification.md) | "100% exact" protocol: freeze proof, per-table byte hashes, objects, grants, app smoke tests |
| [decisions-risks.md](decisions-risks.md) | Decisions with alternatives, risk register, open questions |
| [option-c-kosipa-loan-decision.md](option-c-kosipa-loan-decision.md) | 19 Dec cross-check (X-1…X-7), KOSIPA loan writer on the target, order of work after cutover |
| [REHEARSAL-2-REPORT.md](REHEARSAL-2-REPORT.md) | Rehearsal 2 (19 Dec): timings, results, findings R2-1…R2-5 and L-1…L-3 |
| [REHEARSAL-1-REPORT.md](REHEARSAL-1-REPORT.md) | Rehearsal 1 results, proofs and plan corrections F-1…F-7 |
| [scripts/](scripts/) | `inventory.php`, `snapshot.php`, `compare.py`, `grants-capture.php`, `my.cnf`, `compose.db.yml` |
| [evidence/](evidence/) | `inventory-2026-12-10.json` (sanitized: no credentials, password hashes masked) |

## Evidence limits

- The 6 Next.js databases were **not** inventoried. Their users exist only in .178's env files, and .178 cannot reach srv149 at the moment. The repo's DDL (`apps/web/db/**`, `docs/migration/sql/*`) describes them. They must be inventoried in rehearsal 1.
- uapi reports privileges per database. The real grants are table-level (see the repo SQL). Exact grants are captured at G1.
- Row counts and the newest timestamps are from the moment of the audit. They change with every sale and are recaptured during the freeze.
