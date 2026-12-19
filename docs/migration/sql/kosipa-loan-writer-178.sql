-- kosipa-loan-writer-178.sql — REVIEW-ONLY. Option C of docs/superpowers/plans/2026-12-19-kosipa-prd-loan-decision-monitor-admin.md.
-- Same privilege set as kosipa-loan-writer-production.sql, for the self-managed MariaDB on .178 (container kkisi-mariadb, network kkisi-db
-- 10.250.10.0/24) AFTER the database cutover of docs/superpowers/specs/db-migration-niagahoster-to-178 has passed GO #2. Never run it on
-- srv149 or on the rehearsal container as a production step.
--
-- Why this works on .178 and not on Niagahoster: here the operator is root, so column-level GRANT and a per-account connection cap are
-- available without a hosting ticket. The account is NEW and additive: no existing account or grant from the migration changes, which keeps
-- the "accounts identical to the source" acceptance (verification.md §4) intact. Record it as a documented addition in users-grants-definers.md.
--
-- Run: docker exec -i kkisi-mariadb mariadb   (root via /root/.my.cnf inside the container, over SSH :1980). Replace __WRITER_PASSWORD__
-- from a 0600 file; never paste it into chat, logs or git. Then put the DSN in /opt/apps/genesis.web/.env.production:
--   DATABASE_URL_KOSIPA_LOAN_WRITE=mysql://n1608204_nxkloan:<pw>@kkisi-mariadb:3306/n1608204_smart_kopkar?connection_limit=1&max_idle_connection_lifetime=10&connect_timeout=10&pool_timeout=10
-- Application flags (plan §4) only after the legacy-shared decision and the grant approvals.

-- STEP 1: account (login only from the Docker DB network; at most 2 connections, the app pool is 1).
CREATE USER 'n1608204_nxkloan'@'10.250.10.%' IDENTIFIED BY '__WRITER_PASSWORD__' WITH MAX_USER_CONNECTIONS 2;

-- STEP 2: least privilege. trans_pinjaman: SELECT; UPDATE only status, reject reason, decision stamps, ud/ud_usr.
--   Never cd_usr (maker, ANO-K27), amounts, disbursement or settlement columns. No INSERT, no DELETE, no DDL, no GRANT OPTION.
GRANT SELECT ON `n1608204_smart_kopkar`.`trans_pinjaman` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT UPDATE (`doc_status`, `keterangan_riject`, `posting_doc`, `posting_doc_usr`, `approved_doc`, `approved_doc_usr`, `rejected_doc`, `rejected_doc_usr`, `ud`, `ud_usr`) ON `n1608204_smart_kopkar`.`trans_pinjaman` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT (`id`, `doc_no`, `doc_status`, `keterangan_riject`) ON `n1608204_smart_kopkar`.`trans_pinjaman_pengajuan` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT UPDATE (`doc_status`, `keterangan_riject`) ON `n1608204_smart_kopkar`.`trans_pinjaman_pengajuan` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT (`id`, `nik_kar`, `status_anggota`) ON `n1608204_smart_kopkar`.`m_anggota` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT (`id`, `order_code`) ON `n1608204_smart_kopkar`.`orders` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT (`id`, `url`, `status`) ON `n1608204_smart_kopkar`.`ref_menu` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT (`id_ref_user`, `nama_lengkap`) ON `n1608204_smart_kopkar`.`ref_users` TO 'n1608204_nxkloan'@'10.250.10.%';
GRANT SELECT, INSERT ON `n1608204_kosipa_ledger`.* TO 'n1608204_nxkloan'@'10.250.10.%';

-- STEP 3 (read-only proof, save the output under evidence/ without the password):
--   must list exactly the grants above and NO DELETE, DROP, ALTER, CREATE, INDEX, TRIGGER or GRANT OPTION.
SHOW GRANTS FOR 'n1608204_nxkloan'@'10.250.10.%';
SELECT user, host, max_user_connections FROM mysql.user WHERE user = 'n1608204_nxkloan';

-- STEP 4 (negative tests, as the writer from the genesis-web network namespace, inside a transaction that is rolled back; each must fail with 1143/1142):
--   UPDATE trans_pinjaman SET cd_usr = cd_usr WHERE 1 = 0;           -- maker column refused
--   UPDATE trans_pinjaman SET plan_pinjaman = plan_pinjaman WHERE 1 = 0;       -- principal refused
--   UPDATE trans_pinjaman SET status_pencairan = status_pencairan WHERE 1 = 0; -- disbursement refused
--   UPDATE trans_pinjaman SET status_bayar = status_bayar WHERE 1 = 0;         -- settlement refused
--   DELETE FROM trans_pinjaman WHERE 1 = 0;                           -- refused
--   SELECT * FROM m_anggota LIMIT 0;                                   -- refused (only 3 columns)
--   DELETE FROM n1608204_kosipa_ledger.kosipa_command_ledger WHERE 1 = 0;  -- refused (append-only)

-- ROLLBACK: application first (KOSIPA_LOAN_WRITES_ENABLED unset, loan.decision removed from KOSIPA_WRITE_OWNERSHIP, restart), wait for
-- open transactions to finish, then:
--   REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'n1608204_nxkloan'@'10.250.10.%'; DROP USER 'n1608204_nxkloan'@'10.250.10.%';
