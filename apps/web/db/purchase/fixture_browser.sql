-- Disposable local kkisi_purchase_staging only. Run after fixture_base.sql.
-- IDs 880001/880002 are reserved for browser history. Authentication is separate.
USE kkisi_purchase_staging;

INSERT INTO db_permissions (role_id, permissions)
SELECT 1, 'purchase_report' WHERE NOT EXISTS (
  SELECT 1 FROM db_permissions WHERE role_id = 1 AND permissions = 'purchase_report'
);

INSERT INTO db_purchase (
  id, purchase_code, reference_no, purchase_date, purchase_status, supplier_id, other_charges_input,
  other_charges_tax_id, other_charges_amt, discount_to_all_input, discount_to_all_type, tot_discount_to_all_amt,
  subtotal, round_off, grand_total, purchase_note, created_date, created_by, system_ip, system_name, status,
  paid_amount, return_bit, payment_status, warehouse_id, company_id, jenis_pembelian, payment_type,
  other_charges_input_type, faktur_pajak
) VALUES
  (880001, 'SYNTH-HISTORY-01', 'SYNTH-REF-01', '2026-12-01', 'Received', 890077, 0, 0, 0, 0, 'in_fixed', 0,
   500, 0, 500, 'Fixture riwayat pembelian', '2026-12-01', 'synthetic', '', '', 1, 0, '0', 'Unpaid', 0, 1, 'Reguler', 'Cash', 'in_fixed', 0),
  (880002, 'SYNTH-HISTORY-02', 'SYNTH-REF-02', '2026-12-01', 'Pending', 2, 0, 0, 0, 0, 'in_fixed', 0,
   600, 0, 600, 'Fixture cabang kedua', '2026-12-01', 'synthetic', '', '', 1, 0, '0', 'Unpaid', 0, 2, 'Reguler', 'Cash', 'in_fixed', 0);

INSERT INTO db_purchaseitems (
  id, purchase_id, purchase_status, item_id, purchase_qty, price_per_unit, tax_per, tax_type, discount_amt,
  tax_amt, total_cost, status, profit_margin_per, unit_sales_price, company_id, sales_price_pack, unit_perpack,
  price_pack, discount_type, tax_type_input, purchase_price
) VALUES
  (880001, 880001, 'Ordered', 890078, 5, 100, 0, 'Inclusive', 0, 0, 500, 1, 0, 0, 1, 0, 0, 0, 'in_fixed', 'in_fixed', NULL);

INSERT INTO db_purchasepayments (
  id, purchase_id, payment_date, payment_type, payment, payment_note, created_date, created_by,
  system_ip, system_name, status, company_id
) VALUES
  (880001, 880001, '2026-12-01 13:00:00', 'Cash', 100, 'synthetic', '2026-12-01', 'synthetic', '', '', 1, 1),
  (880002, 880001, '2026-12-01 14:00:00', 'Cash', 200, 'synthetic', '2026-12-01', 'synthetic', '', '', 1, 1);
