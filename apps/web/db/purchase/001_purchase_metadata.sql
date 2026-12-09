-- Apply only to the explicitly attested business schema. Starts empty.
CREATE TABLE nx_purchase_document (
  purchase_id INT NOT NULL,
  company_id INT NOT NULL,
  version INT UNSIGNED NOT NULL,
  state VARCHAR(16) NOT NULL,
  last_event_id BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (purchase_id),
  KEY idx_nx_purchase_scope (company_id,purchase_id)
) ENGINE=InnoDB;

CREATE TABLE nx_purchase_event (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id INT NOT NULL,
  purchase_id INT NOT NULL,
  version INT UNSIGNED NOT NULL,
  actor_id INT NOT NULL,
  operation VARCHAR(32) NOT NULL,
  previous_event_id BIGINT UNSIGNED DEFAULT NULL,
  reversal_of BIGINT UNSIGNED DEFAULT NULL,
  source_table VARCHAR(64) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(2000) NOT NULL,
  snapshot_json LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  created_at DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_nx_purchase_revision (purchase_id,version),
  KEY idx_nx_purchase_events (company_id,purchase_id,id),
  CONSTRAINT chk_nx_purchase_event_json CHECK (JSON_VALID(snapshot_json))
) ENGINE=InnoDB;

CREATE TABLE nx_purchase_command (
  company_id INT NOT NULL,
  command_key VARBINARY(128) NOT NULL,
  actor_id INT NOT NULL,
  operation VARCHAR(32) NOT NULL,
  request_hash BINARY(32) NOT NULL,
  purchase_id INT NOT NULL,
  event_id BIGINT UNSIGNED NOT NULL,
  result_json LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  committed_at DATETIME(6) NOT NULL,
  PRIMARY KEY (company_id,command_key),
  KEY idx_nx_purchase_command_doc (company_id,purchase_id),
  CONSTRAINT chk_nx_purchase_result_json CHECK (JSON_VALID(result_json))
) ENGINE=InnoDB;
