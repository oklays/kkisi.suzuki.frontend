-- Audit predicates used once against production; results are in readonly-results.json.
-- Use a pinned read-only connection. Review scope before any repeat.
SET SESSION max_statement_time=2;
START TRANSACTION READ ONLY;

-- purchase_counts
SELECT COUNT(*) headers, SUM(purchase_status='Received') received, SUM(purchase_status='Ordered') ordered, SUM(purchase_status='Pending') pending, SUM(purchase_status NOT IN ('Received','Ordered','Pending')) other_status, SUM(warehouse_id=0) warehouse_zero, SUM(grand_total<0) negative_total FROM db_purchase;

-- header_without_lines
SELECT COUNT(*) n FROM db_purchase p LEFT JOIN (SELECT purchase_id FROM db_purchaseitems GROUP BY purchase_id) d ON d.purchase_id=p.id WHERE d.purchase_id IS NULL;

-- received_without_lines
SELECT COUNT(*) n FROM db_purchase p LEFT JOIN (SELECT purchase_id FROM db_purchaseitems GROUP BY purchase_id) d ON d.purchase_id=p.id WHERE d.purchase_id IS NULL AND p.purchase_status='Received';

-- orphan_detail
SELECT COUNT(*) n FROM db_purchaseitems d LEFT JOIN db_purchase p ON p.id=d.purchase_id WHERE p.id IS NULL;

-- orphan_product
SELECT COUNT(*) n FROM db_purchaseitems d LEFT JOIN db_items i ON i.id=d.item_id WHERE i.id IS NULL;

-- company_mismatch
SELECT SUM(d.company_id<>p.company_id) detail_header, SUM(i.company_id<>p.company_id) item_header FROM db_purchaseitems d JOIN db_purchase p ON p.id=d.purchase_id JOIN db_items i ON i.id=d.item_id;

-- invalid_lines
SELECT SUM(purchase_qty<=0) nonpositive_qty, SUM(unit_perpack<=0) nonpositive_pack, SUM(price_per_unit<0 OR purchase_price<0) negative_price, SUM(purchase_price IS NULL) null_purchase_price FROM db_purchaseitems;

-- duplicate_codes
SELECT COUNT(*) groups_count, COALESCE(SUM(n-1),0) excess_rows FROM (SELECT COUNT(*) n FROM db_purchase GROUP BY company_id,purchase_code HAVING COUNT(*)>1) q;

-- duplicate_item_groups
SELECT COUNT(*) groups_count, COALESCE(SUM(n-1),0) excess_rows FROM (SELECT COUNT(*) n FROM db_purchaseitems GROUP BY purchase_id,item_id HAVING COUNT(*)>1) q;

-- status_mismatch
SELECT COUNT(*) n FROM db_purchaseitems d JOIN db_purchase p ON p.id=d.purchase_id WHERE d.purchase_status<>p.purchase_status;

-- payment_orphans
SELECT COUNT(*) n FROM db_purchasepayments d LEFT JOIN db_purchase p ON p.id=d.purchase_id WHERE p.id IS NULL;

-- paid_mismatch
SELECT COUNT(*) n FROM db_purchase p LEFT JOIN (SELECT purchase_id,SUM(payment) paid FROM db_purchasepayments GROUP BY purchase_id) x ON x.purchase_id=p.id WHERE ABS(p.paid_amount-COALESCE(x.paid,0))>0.009;

-- warehouse_count
SELECT COUNT(*) n FROM db_warehouse;

-- recent_total_difference
SELECT COUNT(*) sampled_headers, SUM(ABS(p.subtotal-COALESCE(x.line_total,0))>0.009) subtotal_diff FROM (SELECT id,subtotal FROM db_purchase ORDER BY id DESC LIMIT 100) p LEFT JOIN (SELECT purchase_id,SUM(total_cost) line_total FROM db_purchaseitems GROUP BY purchase_id) x ON x.purchase_id=p.id;

-- explain_list_legacy
EXPLAIN SELECT p.id,p.purchase_date,p.purchase_code,s.supplier_name FROM db_purchase p JOIN db_suppliers s ON s.id=p.supplier_id WHERE p.company_id=1 AND YEAR(p.purchase_date)>=2026 AND MONTH(p.purchase_date)>=11 AND DAY(p.purchase_date)>=1 AND YEAR(p.purchase_date)<=2026 AND MONTH(p.purchase_date)<=12 AND DAY(p.purchase_date)<=9 ORDER BY p.id DESC LIMIT 25;

-- explain_list_range
EXPLAIN SELECT p.id,p.purchase_date,p.purchase_code,s.supplier_name FROM db_purchase p JOIN db_suppliers s ON s.id=p.supplier_id WHERE p.company_id=1 AND p.purchase_date>='2026-11-01' AND p.purchase_date<'2026-12-10' ORDER BY p.id DESC LIMIT 25;

-- explain_item_lookup
EXPLAIN SELECT id,item_name,custom_barcode,purchase_price FROM db_items WHERE company_id=1 AND (UPPER(item_name) LIKE UPPER('%SYNTHETIC%') OR UPPER(custom_barcode) LIKE UPPER('%SYNTHETIC%'));

-- explain_detail
EXPLAIN SELECT item_id,purchase_qty,total_cost FROM db_purchaseitems WHERE purchase_id=1;

ROLLBACK;

-- Additional later bounded read-only checks, separate snapshot; runtime-results.json.
SET SESSION max_statement_time=2;
START TRANSACTION READ ONLY;
SELECT COUNT(*) n FROM db_purchaseitemsreturn d LEFT JOIN db_purchasereturn h ON h.id=d.return_id WHERE h.id IS NULL;
SELECT COUNT(*) n FROM (SELECT d.purchase_id,d.item_id,SUM(d.return_qty) r FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id GROUP BY d.purchase_id,d.item_id) r JOIN (SELECT purchase_id,item_id,SUM(purchase_qty) p FROM db_purchaseitems GROUP BY purchase_id,item_id) p ON p.purchase_id=r.purchase_id AND p.item_id=r.item_id WHERE r.r>p.p;
ROLLBACK;
