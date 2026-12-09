-- D-01 writer fence. Apply with the schema owner account to the attested business schema only.
-- Tables, function and triggers are additive. 004_writer_fence_rollback.sql removes the enforcement objects.
--
-- Ownership is recorded per company and domain:
--   purchase     regular (Reguler) documents in db_purchase, db_purchaseitems, db_purchasepayments, db_purchasereturn,
--                db_purchaseitemsreturn, db_purchasepaymentsreturn
--   consignment  the same tables for Konsinyasi documents (D-05: Next.js does not write them, so this normally stays legacy)
--   purchase or consignment  db_supplier_payments, a projection legacy rebuilds per supplier across both kinds
--   stock     db_items.stock, db_stockentry, db_salesitems, db_salesitemsreturn (item lines of every stock source
--             outside the purchase domain)
-- Owners: legacy (default when no row exists), frozen (nobody writes), nextjs (only registered Next.js accounts).
-- Under a legacy owner the purchase domain refuses registered Next.js purchase accounts, so the two purchase
-- writers can never both be active. The stock domain under a legacy owner keeps today's coexistence.
--
-- Every guarded write reads the fence row with a shared lock. An ownership change takes the exclusive lock, so it
-- waits until every in-flight guarded transaction on that company ends, and every later write sees the new owner.

-- Each trigger change needs an exclusive metadata lock on its table. Fail fast instead of queueing every POS query
-- behind a long open transaction; the script is repeatable, so rerun it once the table is quiet.
SET SESSION lock_wait_timeout = 3;
CREATE TABLE IF NOT EXISTS nx_writer_fence (
  company_id INT NOT NULL,
  domain VARCHAR(16) NOT NULL,
  owner VARCHAR(16) NOT NULL,
  epoch INT UNSIGNED NOT NULL,
  changed_at DATETIME(6) NOT NULL,
  changed_by VARCHAR(100) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  PRIMARY KEY (company_id, domain),
  CONSTRAINT chk_nx_fence_domain CHECK (domain IN ('purchase', 'consignment', 'stock')),
  CONSTRAINT chk_nx_fence_owner CHECK (owner IN ('legacy', 'frozen', 'nextjs'))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS nx_writer_account (
  account VARCHAR(80) NOT NULL,
  domain VARCHAR(16) NOT NULL,
  PRIMARY KEY (account, domain),
  CONSTRAINT chk_nx_account_domain CHECK (domain IN ('purchase', 'consignment', 'stock', 'operator'))
) ENGINE=InnoDB;

-- Installs made before the consignment domain existed get the widened checks; a rerun replaces them with themselves.
ALTER TABLE nx_writer_fence DROP CONSTRAINT IF EXISTS chk_nx_fence_domain;
ALTER TABLE nx_writer_fence ADD CONSTRAINT chk_nx_fence_domain CHECK (domain IN ('purchase', 'consignment', 'stock'));
ALTER TABLE nx_writer_account DROP CONSTRAINT IF EXISTS chk_nx_account_domain;
ALTER TABLE nx_writer_account ADD CONSTRAINT chk_nx_account_domain CHECK (domain IN ('purchase', 'consignment', 'stock', 'operator'));

CREATE TABLE IF NOT EXISTS nx_writer_fence_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id INT NOT NULL,
  domain VARCHAR(16) NOT NULL,
  from_owner VARCHAR(16) DEFAULT NULL,
  to_owner VARCHAR(16) NOT NULL,
  epoch INT UNSIGNED NOT NULL,
  changed_at DATETIME(6) NOT NULL,
  changed_by VARCHAR(100) NOT NULL,
  session_account VARCHAR(160) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_nx_fence_log_scope (company_id, domain, id)
) ENGINE=InnoDB;

DELIMITER //

DROP FUNCTION IF EXISTS nx_writer_permitted//
CREATE FUNCTION nx_writer_permitted(p_company INT, p_domain VARCHAR(16)) RETURNS TINYINT
  NOT DETERMINISTIC READS SQL DATA SQL SECURITY DEFINER
BEGIN
  DECLARE v_owner VARCHAR(16) DEFAULT NULL;
  DECLARE v_registered INT DEFAULT 0;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_owner = NULL;
  IF p_company IS NOT NULL THEN
    SELECT owner INTO v_owner FROM nx_writer_fence WHERE company_id = p_company AND domain = p_domain LOCK IN SHARE MODE;
  END IF;
  -- A registered Next.js purchase account also counts as a consignment writer, so a legacy-owned consignment domain
  -- refuses it even though nobody registers accounts for consignment today.
  SELECT COUNT(*) INTO v_registered FROM nx_writer_account
    WHERE account = SUBSTRING_INDEX(USER(), '@', 1) AND (domain = p_domain OR (p_domain = 'consignment' AND domain = 'purchase'));
  SET v_owner = COALESCE(v_owner, 'legacy');
  IF v_owner = 'frozen' THEN RETURN 0; END IF;
  IF v_owner = 'nextjs' THEN RETURN v_registered > 0; END IF;
  IF p_domain IN ('purchase', 'consignment') THEN RETURN v_registered = 0; END IF;
  RETURN 1;
END//

-- Konsinyasi documents form their own domain; anything else, including a missing header, is a regular purchase.
DROP FUNCTION IF EXISTS nx_purchase_domain//
CREATE FUNCTION nx_purchase_domain(p_kind VARCHAR(32)) RETURNS VARCHAR(16) DETERMINISTIC NO SQL
  RETURN IF(p_kind = 'Konsinyasi', 'consignment', 'purchase')//

DROP PROCEDURE IF EXISTS nx_fence_assert//
CREATE PROCEDURE nx_fence_assert(p_company INT, p_domain VARCHAR(16)) NOT DETERMINISTIC READS SQL DATA SQL SECURITY DEFINER
BEGIN
  DECLARE v_message VARCHAR(64);
  IF nx_writer_permitted(p_company, p_domain) = 0 THEN
    SET v_message = CONCAT('NX_WRITER_FENCED ', p_domain);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
END//

-- The supplier payment projection is rebuilt by legacy after any payment of either kind, so it accepts whoever owns
-- regular or consignment purchases for the company. db_purchasepayments stays the source of truth.
DROP PROCEDURE IF EXISTS nx_fence_assert_projection//
CREATE PROCEDURE nx_fence_assert_projection(p_company INT) NOT DETERMINISTIC READS SQL DATA SQL SECURITY DEFINER
BEGIN
  IF nx_writer_permitted(p_company, 'purchase') = 0 AND nx_writer_permitted(p_company, 'consignment') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED purchase';
  END IF;
END//

-- Only the schema owner that defined these objects, or an account it registered as operator, may change ownership
-- or registrations. The legacy application account must therefore be neither (checked before cutover).
DROP FUNCTION IF EXISTS nx_fence_admin//
CREATE FUNCTION nx_fence_admin() RETURNS TINYINT NOT DETERMINISTIC READS SQL DATA SQL SECURITY DEFINER
BEGIN
  DECLARE v_operator INT DEFAULT 0;
  IF SUBSTRING_INDEX(USER(), '@', 1) = SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN RETURN 1; END IF;
  SELECT COUNT(*) INTO v_operator FROM nx_writer_account WHERE account = SUBSTRING_INDEX(USER(), '@', 1) AND domain = 'operator';
  RETURN v_operator > 0;
END//

DROP TRIGGER IF EXISTS nx_account_bi//
CREATE TRIGGER nx_account_bi BEFORE INSERT ON nx_writer_account FOR EACH ROW
  IF nx_fence_admin() = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_OPERATOR registration needs the fence operator'; END IF//
DROP TRIGGER IF EXISTS nx_account_bu//
CREATE TRIGGER nx_account_bu BEFORE UPDATE ON nx_writer_account FOR EACH ROW
  IF nx_fence_admin() = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_OPERATOR registration needs the fence operator'; END IF//
DROP TRIGGER IF EXISTS nx_account_bd//
CREATE TRIGGER nx_account_bd BEFORE DELETE ON nx_writer_account FOR EACH ROW
  IF nx_fence_admin() = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_OPERATOR registration needs the fence operator'; END IF//

-- Ownership changes: one step at a time through frozen, epoch strictly +1, never straight from legacy to nextjs.
DROP TRIGGER IF EXISTS nx_fence_bi//
CREATE TRIGGER nx_fence_bi BEFORE INSERT ON nx_writer_fence FOR EACH ROW BEGIN
  IF nx_fence_admin() = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_OPERATOR ownership changes need the fence operator';
  END IF;
  IF NEW.owner = 'nextjs' OR NEW.epoch <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_TRANSITION a new fence row starts at legacy or frozen, epoch 1';
  END IF;
END//
DROP TRIGGER IF EXISTS nx_fence_bu//
CREATE TRIGGER nx_fence_bu BEFORE UPDATE ON nx_writer_fence FOR EACH ROW BEGIN
  IF nx_fence_admin() = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_OPERATOR ownership changes need the fence operator';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.domain <> OLD.domain OR NEW.epoch <> OLD.epoch + 1 OR NEW.owner = OLD.owner
     OR (OLD.owner IN ('legacy', 'nextjs') AND NEW.owner <> 'frozen') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_TRANSITION ownership moves through frozen with epoch + 1';
  END IF;
END//
DROP TRIGGER IF EXISTS nx_fence_bd//
CREATE TRIGGER nx_fence_bd BEFORE DELETE ON nx_writer_fence FOR EACH ROW BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_FENCE_TRANSITION fence rows are never deleted';
END//
DROP TRIGGER IF EXISTS nx_fence_ai//
CREATE TRIGGER nx_fence_ai AFTER INSERT ON nx_writer_fence FOR EACH ROW
  INSERT INTO nx_writer_fence_log (company_id, domain, from_owner, to_owner, epoch, changed_at, changed_by, session_account, reason)
  VALUES (NEW.company_id, NEW.domain, NULL, NEW.owner, NEW.epoch, NEW.changed_at, NEW.changed_by, USER(), NEW.reason)//
DROP TRIGGER IF EXISTS nx_fence_au//
CREATE TRIGGER nx_fence_au AFTER UPDATE ON nx_writer_fence FOR EACH ROW
  INSERT INTO nx_writer_fence_log (company_id, domain, from_owner, to_owner, epoch, changed_at, changed_by, session_account, reason)
  VALUES (NEW.company_id, NEW.domain, OLD.owner, NEW.owner, NEW.epoch, NEW.changed_at, NEW.changed_by, USER(), NEW.reason)//

-- Purchase and consignment domains. Child rows resolve company and kind from their header because legacy payment
-- inserts omit company_id. An update checks the row before and after, so moving a row across documents or kinds needs
-- both owners.
DROP TRIGGER IF EXISTS nx_fence_purchase_bi//
CREATE TRIGGER nx_fence_purchase_bi BEFORE INSERT ON db_purchase FOR EACH ROW
  CALL nx_fence_assert(NEW.company_id, nx_purchase_domain(NEW.jenis_pembelian))//
DROP TRIGGER IF EXISTS nx_fence_purchase_bu//
CREATE TRIGGER nx_fence_purchase_bu BEFORE UPDATE ON db_purchase FOR EACH ROW BEGIN
  CALL nx_fence_assert(OLD.company_id, nx_purchase_domain(OLD.jenis_pembelian));
  CALL nx_fence_assert(NEW.company_id, nx_purchase_domain(NEW.jenis_pembelian));
END//
DROP TRIGGER IF EXISTS nx_fence_purchase_bd//
CREATE TRIGGER nx_fence_purchase_bd BEFORE DELETE ON db_purchase FOR EACH ROW
  CALL nx_fence_assert(OLD.company_id, nx_purchase_domain(OLD.jenis_pembelian))//

DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bi//
CREATE TRIGGER nx_fence_purchaseitems_bi BEFORE INSERT ON db_purchaseitems FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)))//
DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bu//
CREATE TRIGGER nx_fence_purchaseitems_bu BEFORE UPDATE ON db_purchaseitems FOR EACH ROW BEGIN
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)));
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)));
END//
DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bd//
CREATE TRIGGER nx_fence_purchaseitems_bd BEFORE DELETE ON db_purchaseitems FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)))//

DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bi//
CREATE TRIGGER nx_fence_purchasepayments_bi BEFORE INSERT ON db_purchasepayments FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)))//
DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bu//
CREATE TRIGGER nx_fence_purchasepayments_bu BEFORE UPDATE ON db_purchasepayments FOR EACH ROW BEGIN
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)));
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)));
END//
DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bd//
CREATE TRIGGER nx_fence_purchasepayments_bd BEFORE DELETE ON db_purchasepayments FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)))//

DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bi//
CREATE TRIGGER nx_fence_purchasereturn_bi BEFORE INSERT ON db_purchasereturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)))//
DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bu//
CREATE TRIGGER nx_fence_purchasereturn_bu BEFORE UPDATE ON db_purchasereturn FOR EACH ROW BEGIN
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)));
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = NEW.purchase_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = NEW.purchase_id)));
END//
DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bd//
CREATE TRIGGER nx_fence_purchasereturn_bd BEFORE DELETE ON db_purchasereturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT h.company_id FROM db_purchase h WHERE h.id = OLD.purchase_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchase h WHERE h.id = OLD.purchase_id)))//

DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bi//
CREATE TRIGGER nx_fence_purchaseitemsreturn_bi BEFORE INSERT ON db_purchaseitemsreturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = NEW.return_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = NEW.return_id)))//
DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bu//
CREATE TRIGGER nx_fence_purchaseitemsreturn_bu BEFORE UPDATE ON db_purchaseitemsreturn FOR EACH ROW BEGIN
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = OLD.return_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = OLD.return_id)));
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = NEW.return_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = NEW.return_id)));
END//
DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bd//
CREATE TRIGGER nx_fence_purchaseitemsreturn_bd BEFORE DELETE ON db_purchaseitemsreturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = OLD.return_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = OLD.return_id)))//

DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bi//
CREATE TRIGGER nx_fence_purchasepaymentsreturn_bi BEFORE INSERT ON db_purchasepaymentsreturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = NEW.return_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = NEW.return_id)))//
DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bu//
CREATE TRIGGER nx_fence_purchasepaymentsreturn_bu BEFORE UPDATE ON db_purchasepaymentsreturn FOR EACH ROW BEGIN
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = OLD.return_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = OLD.return_id)));
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = NEW.return_id), NEW.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = NEW.return_id)));
END//
DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bd//
CREATE TRIGGER nx_fence_purchasepaymentsreturn_bd BEFORE DELETE ON db_purchasepaymentsreturn FOR EACH ROW
  CALL nx_fence_assert(COALESCE((SELECT x.company_id FROM db_purchasereturn x WHERE x.id = OLD.return_id), OLD.company_id), nx_purchase_domain((SELECT h.jenis_pembelian FROM db_purchasereturn x JOIN db_purchase h ON h.id = x.purchase_id WHERE x.id = OLD.return_id)))//

DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bi//
CREATE TRIGGER nx_fence_supplier_payments_bi BEFORE INSERT ON db_supplier_payments FOR EACH ROW
  CALL nx_fence_assert_projection(COALESCE((SELECT s.company_id FROM db_suppliers s WHERE s.id = NEW.supplier_id), NEW.company_id))//
DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bu//
CREATE TRIGGER nx_fence_supplier_payments_bu BEFORE UPDATE ON db_supplier_payments FOR EACH ROW BEGIN
  CALL nx_fence_assert_projection(COALESCE((SELECT s.company_id FROM db_suppliers s WHERE s.id = OLD.supplier_id), OLD.company_id));
  CALL nx_fence_assert_projection(COALESCE((SELECT s.company_id FROM db_suppliers s WHERE s.id = NEW.supplier_id), NEW.company_id));
END//
DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bd//
CREATE TRIGGER nx_fence_supplier_payments_bd BEFORE DELETE ON db_supplier_payments FOR EACH ROW
  CALL nx_fence_assert_projection(COALESCE((SELECT s.company_id FROM db_suppliers s WHERE s.id = OLD.supplier_id), OLD.company_id))//

-- Stock domain. The PPOB balance row is a separate wallet, not stock, and stays outside the fence.
DROP TRIGGER IF EXISTS nx_fence_items_bu//
CREATE TRIGGER nx_fence_items_bu BEFORE UPDATE ON db_items FOR EACH ROW
  IF NOT (NEW.stock <=> OLD.stock) AND OLD.custom_barcode <> 'SALDOPPOB'
     AND nx_writer_permitted(OLD.company_id, 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_stockentry_bi//
CREATE TRIGGER nx_fence_stockentry_bi BEFORE INSERT ON db_stockentry FOR EACH ROW
  IF nx_writer_permitted(COALESCE((SELECT i.company_id FROM db_items i WHERE i.id = NEW.item_id), NEW.company_id), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_stockentry_bu//
CREATE TRIGGER nx_fence_stockentry_bu BEFORE UPDATE ON db_stockentry FOR EACH ROW
  IF nx_writer_permitted(COALESCE((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id), OLD.company_id), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_stockentry_bd//
CREATE TRIGGER nx_fence_stockentry_bd BEFORE DELETE ON db_stockentry FOR EACH ROW
  IF nx_writer_permitted(COALESCE((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id), OLD.company_id), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitems_bi//
CREATE TRIGGER nx_fence_salesitems_bi BEFORE INSERT ON db_salesitems FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = NEW.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitems_bu//
CREATE TRIGGER nx_fence_salesitems_bu BEFORE UPDATE ON db_salesitems FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitems_bd//
CREATE TRIGGER nx_fence_salesitems_bd BEFORE DELETE ON db_salesitems FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bi//
CREATE TRIGGER nx_fence_salesitemsreturn_bi BEFORE INSERT ON db_salesitemsreturn FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = NEW.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bu//
CREATE TRIGGER nx_fence_salesitemsreturn_bu BEFORE UPDATE ON db_salesitemsreturn FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bd//
CREATE TRIGGER nx_fence_salesitemsreturn_bd BEFORE DELETE ON db_salesitemsreturn FOR EACH ROW
  IF nx_writer_permitted((SELECT i.company_id FROM db_items i WHERE i.id = OLD.item_id AND i.custom_barcode <> 'SALDOPPOB'), 'stock') = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_WRITER_FENCED stock';
  END IF//

DELIMITER ;
