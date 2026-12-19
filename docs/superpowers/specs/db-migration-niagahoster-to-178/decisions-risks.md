# Decisions, risks and open questions

## Decisions (recommended; the owner said they will follow them)

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| D-01 | MariaDB 10.11 LTS in Docker | MySQL 8.0/8.4: different collations, a different `utf8` alias and different definer/auth handling, so legacy SQL would need re-testing. MariaDB 11.x: new defaults and optimizer, not needed now | Same engine line as the source, so dumps restore with identical semantics. Supported until 2028 |
| D-02 | Keep all DB names (`n1608204_*`), user names, password hashes and grants | Rename to clean names now | Zero code or config change apart from the DSN host. Renaming is a separate, later project |
| D-03 | Copy server behaviour exactly (`sql_mode`, charset, tz) | Use "better" strict defaults | 26 + 16 tables hold zero dates. Legacy CI code relies on non-strict mode. Changing it means a code project, not a migration |
| D-04 | Move the legacy PHP apps to .178 in the same window | (a) Legacy stays on Niagahoster and uses the .178 DB remotely. (b) Phased: DB first, apps later | (a) needs a public 3306 on .178 or a tunnel shared hosting cannot keep up. It adds WAN latency to every query of chatty CI pages and keeps the exact link that failed on 10 Dec. (b) implies (a) for the interim |
| D-05 | Freeze + dump + verify, one window | Replication or CDC | The source has `log_bin=OFF`, and shared hosting gives no REPLICATION privileges. A freeze is the only way to prove 100% equality |
| D-06 | Data dumped by app users at cutover; procedures and grants from a root-level backup taken in rehearsal and proven unchanged at cutover | A full cPanel backup during the window | The full account backup includes about 13 GB of files and is slow. App-user dumps of 1.2 GB take minutes. Procedures last changed in 2024 |
| D-07 | Dedicated LV, resource limits, no published port, internal network | DB on the shared root LV; port 3306 on the host | .178 also runs other projects' production. Isolation goes both ways |
| D-08 | Keep srv149 frozen (503) for 14 days as rollback and evidence | Shut it down right away | Cheap insurance. Also detects forgotten writers |

## Risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-01 | The cPanel backup lacks procedure bodies or grants | Medium | Blocks cutover | Proven in rehearsal 1. Fallback: Niagahoster support exports a root-level dump |
| R-02 | Forgotten writer (cron at the provider, IAK callback, another app) writes after the freeze | Medium | Data drift | Freeze proof A = B over 5 min; 14-day watch of the old DBs; srv149 503 |
| R-03 | Charset or zero-date change during dump/restore | Low | Silent corruption | Byte-level HEX hashes per table. Fallback `--default-character-set=binary` |
| R-04 | IAK blocks the new egress IP | Unknown (G3) | PPOB down | Confirm or whitelist before cutover; PPOB inquiry in smoke tests |
| R-05 | Outbound SMTP or SMS from .178 is blocked (as it is now towards Hostinger) | Unknown (G4) | Notifications fail | Test in rehearsal; use a different relay if needed |
| R-06 | .178 is a shared, DEV-labelled host (about 90 containers, load 6–7 on 32 cores, 10 GiB RAM free) | Medium | Noisy neighbours, a single host for all KKISI production | Limits, dedicated LV, monitoring, offsite backups. **Medium term: move kkisi-db and the apps to a dedicated VM (OQ-1)** |
| R-07 | PHP 5.6 containers (EOL images) | Existing | Security | Containers isolate it better than shared hosting. Retire it through the Next.js programme |
| R-08 | Stale DNS sends users to srv149 after the switch | Medium | Confusion, no data loss (503) | TTL 300 at T‑48 h; srv149 stays 503 |
| R-09 | `dev.smartkkisi` runs `APP_ENV=live` against the production DB | Existing | Test traffic in production data | Gate G6: repoint it to a staging copy, or keep it identical and document that |
| R-10 | Only one operator knows the procedure | Medium | Execution risk | Two rehearsals; this runbook; a second person witnesses the as-of certificate |
| R-11 | No backup history today; the new backups fail silently | Low | Data loss | Alerting on backup age; weekly automated restore test |

## Open questions for the owner

| ID | Question | Recommendation |
|---|---|---|
| OQ-1 | Keep kkisi-db on .178 long term, or a dedicated VM (another IP in 117.54.42.176/28)? | Start on .178 (this plan); plan a dedicated VM within 3 months |
| OQ-2 | Offsite backup destination? | The GCP server 34.101.195.90 or a GCS bucket, encrypted with restic |
| OQ-3 | Alert channel? | Telegram bot or email to the owner and ops |
| OQ-4 | Lock `n1608204_kkisi@%.%.%.%` (a remote-login account on the source)? | Yes, after go-live. It is unreachable on the target anyway |
| OQ-5 | Which night, and who are the finance and ops witnesses? | A Saturday night outside the last 3 days of the month |
| OQ-6 | What happens to `smart_kopkar_toko` (dormant since 2024)? | Migrate it as-is (nothing left behind). Archive it later |

## Out of scope

The company website `kkisitb2.id`, email hosting, schema or charset modernisation, retiring the legacy apps, and fixing the login 500→503 bug from the 10 Dec incident. That bug is tracked separately, and should still be fixed before cutover so the maintenance state shows the right message.
