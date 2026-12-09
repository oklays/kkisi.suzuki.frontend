-- H-05 historical anomaly report: supplier returns netted twice by legacy return processing.
-- READ ONLY. Aggregates only: no supplier, document or user identifiers leave the database.
-- Run inside START TRANSACTION READ ONLY ... ROLLBACK with a statement time cap.
-- Legacy Purchase_returns_model lowers db_purchase.grand_total by the return AND raises
-- db_suppliers.purchase_return_due by (return grand_total - paid_amount). A reader that takes
-- purchase due (grand_total - paid) and then subtracts purchase_return_due counts the return twice.

-- 1. Linked returns by kind and year: netted headers and the double-counted receivable.
SELECT COALESCE(p.jenis_pembelian, '(none)') AS kind,
       YEAR(r.return_date) AS return_year,
       COUNT(*) AS returns_linked,
       SUM(p.return_bit = 1) AS headers_flagged_netted,
       SUM(r.grand_total) AS return_total,
       SUM(COALESCE(r.paid_amount, 0)) AS refunds_recorded,
       SUM(r.grand_total - COALESCE(r.paid_amount, 0)) AS double_counted_receivable
FROM db_purchasereturn r
JOIN db_purchase p ON p.id = r.purchase_id AND p.company_id = r.company_id
GROUP BY kind, return_year WITH ROLLUP;

-- 2. Supplier cache: suppliers carrying a return due, and drift between the cache and its source.
SELECT COUNT(*) AS suppliers_with_return_due,
       SUM(s.purchase_return_due) AS cached_return_due,
       SUM(ABS(s.purchase_return_due - COALESCE(src.due, 0)) > 0.005) AS suppliers_with_cache_drift
FROM db_suppliers s
LEFT JOIN (SELECT supplier_id, SUM(grand_total - COALESCE(paid_amount, 0)) AS due
           FROM db_purchasereturn GROUP BY supplier_id) src ON src.supplier_id = s.id
WHERE s.purchase_return_due <> 0 OR src.due <> 0;

-- 3. Netted headers whose stored total went negative, or whose payments exceed the netted total
--    (unrecognised supplier credit), and returns whose header was never flagged as netted.
SELECT SUM(p.grand_total < 0) AS netted_headers_negative_total,
       SUM(p.paid_amount > p.grand_total) AS netted_headers_overpaid,
       SUM(GREATEST(p.paid_amount - p.grand_total, 0)) AS unrecognised_supplier_credit
FROM db_purchase p
WHERE p.return_bit = 1;

SELECT COUNT(*) AS returns_on_unflagged_headers
FROM db_purchasereturn r
JOIN db_purchase p ON p.id = r.purchase_id AND p.company_id = r.company_id
WHERE COALESCE(p.return_bit, 0) <> 1;
