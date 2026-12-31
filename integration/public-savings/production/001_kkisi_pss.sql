-- Secure link (production) feature database — spec docs/superpowers/specs/public-simpanan-sukarela/22_PRODUCTION_SECURE_LINK_WAJIB.md.
-- Target: a SEPARATE database (production: n1608204_kkisi_pss). Nothing here touches smart_kopkar: legacy reads use the existing
-- reader account, and the request row is written by the live member-intake writer. Idempotent (IF NOT EXISTS); never drops anything.
-- Runtime account: SELECT, INSERT, UPDATE on this database only (no DELETE, no DDL).

CREATE TABLE IF NOT EXISTS pss_link (
  id              CHAR(32)         NOT NULL,
  member_id       INT UNSIGNED     NOT NULL,
  savings_type    VARCHAR(30)      NOT NULL,
  member_name     VARCHAR(80)      NOT NULL,              -- display only (console list)
  member_masked   VARCHAR(20)      NOT NULL,              -- masked NIK
  token_hash      CHAR(64)         NOT NULL,
  contact_hash    CHAR(64)         NOT NULL,
  state           VARCHAR(12)      NOT NULL,              -- ACTIVE | CONSUMED | REVOKED (EXPIRED is derived from expires_ms)
  failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_ms      BIGINT           NOT NULL,
  created_ms      BIGINT           NOT NULL,
  created_by      VARCHAR(64)      NOT NULL,              -- console actor ref
  revoked_ms      BIGINT           NULL,
  revoked_by      VARCHAR(64)      NULL,
  revoke_reason   VARCHAR(200)     NULL,
  consumed_ms     BIGINT           NULL,
  doc_no          VARCHAR(40)      NULL,                  -- 'PENDING' while the legacy intake runs, then trans_simpanan_pengajuan.doc_no
  PRIMARY KEY (id),
  UNIQUE KEY pss_link_token (token_hash),
  KEY pss_link_member_state (member_id, state),
  KEY pss_link_created (created_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_challenge (
  id          CHAR(32)         NOT NULL,
  link_id     CHAR(32)         NOT NULL,
  member_id   INT UNSIGNED     NOT NULL,
  code_hash   CHAR(64)         NULL,                      -- cleared once used or superseded
  channel     VARCHAR(10)      NOT NULL,                  -- WHATSAPP | EMAIL
  state       TINYINT UNSIGNED NOT NULL DEFAULT 0,        -- 0 open, 1 used, 2 superseded
  created_ms  BIGINT           NOT NULL,
  expires_ms  BIGINT           NOT NULL,
  PRIMARY KEY (id),
  KEY pss_challenge_link (link_id),
  KEY pss_challenge_member_created (member_id, created_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_proof (
  id           CHAR(32) NOT NULL,
  link_id      CHAR(32) NOT NULL,
  proof_hash   CHAR(64) NOT NULL,
  contact_hash CHAR(64) NOT NULL,
  created_ms   BIGINT   NOT NULL,
  expires_ms   BIGINT   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY pss_proof_hash (proof_hash),
  KEY pss_proof_link (link_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_application (
  doc_no          VARCHAR(40)  NOT NULL,
  link_id         CHAR(32)     NOT NULL,
  member_id       INT UNSIGNED NOT NULL,
  savings_type    VARCHAR(30)  NOT NULL,
  member_name     VARCHAR(80)  NOT NULL,
  member_masked   VARCHAR(20)  NOT NULL,
  original_rp     BIGINT       NULL,
  requested_rp    BIGINT       NOT NULL,
  envelope_cipher MEDIUMTEXT   NOT NULL,                  -- AES-256-GCM sealed evidence envelope (snapshot + member display data)
  envelope_hash   CHAR(64)     NOT NULL,
  pdf_ref         VARCHAR(48)  NULL,                      -- pss-pdf-<hex> in pss_blob
  created_ms      BIGINT       NOT NULL,
  PRIMARY KEY (doc_no),
  UNIQUE KEY pss_application_link (link_id),
  KEY pss_application_member (member_id),
  KEY pss_application_created (created_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_blob (
  ref        VARCHAR(48) NOT NULL,                        -- pss-signature-<hex> (artifact store reference)
  sealed     MEDIUMBLOB  NOT NULL,                        -- already encrypted by the artifact store
  created_ms BIGINT      NOT NULL,
  PRIMARY KEY (ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_delivery (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  link_id      CHAR(32)        NOT NULL,
  kind         VARCHAR(12)     NOT NULL,                  -- LINK | OTP | CONFIRMATION
  channel      VARCHAR(10)     NOT NULL,                  -- WHATSAPP | EMAIL
  status       VARCHAR(10)     NOT NULL,                  -- SENT | QUEUED | FAILED
  provider_ref VARCHAR(128)    NULL,
  error        VARCHAR(64)     NULL,
  created_ms   BIGINT          NOT NULL,
  PRIMARY KEY (id),
  KEY pss_delivery_link (link_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pss_audit (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  link_id    CHAR(32)        NULL,
  member_id  INT UNSIGNED    NULL,
  event      VARCHAR(40)     NOT NULL,
  actor_ref  VARCHAR(64)     NULL,
  detail     VARCHAR(200)    NULL,
  created_ms BIGINT          NOT NULL,
  PRIMARY KEY (id),
  KEY pss_audit_member (member_id),
  KEY pss_audit_created (created_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
