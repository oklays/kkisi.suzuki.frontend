-- Synthetic fence state for the isolated command fixture. Apply after 004_writer_fence.sql.
-- Company 1 hands its purchase domain to Next.js through frozen. Company 2 stays on the legacy default.
INSERT IGNORE INTO nx_writer_account (account, domain) VALUES
  ('purchase_writer', 'purchase'), ('purchase_writer', 'stock'), ('purchase_fixture_pos', 'stock'), ('fence_operator', 'operator');
INSERT INTO nx_writer_fence (company_id, domain, owner, epoch, changed_at, changed_by, reason)
  SELECT 1, 'purchase', 'frozen', 1, NOW(6), 'fixture', 'Synthetic cutover rehearsal: freeze legacy purchase writes'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM nx_writer_fence WHERE company_id = 1 AND domain = 'purchase');
UPDATE nx_writer_fence SET owner = 'nextjs', epoch = epoch + 1, changed_at = NOW(6), changed_by = 'fixture',
  reason = 'Synthetic cutover rehearsal: Next.js owns purchase writes'
  WHERE company_id = 1 AND domain = 'purchase' AND owner = 'frozen';
-- D-05: a synthetic consignment (Konsinyasi) document of company 1, below the auto-increment range so no writer reuses its id. Its domain has no fence row, so it stays with legacy
-- while Next.js owns the company's regular purchases. Pending and unpaid: it has no stock or money effect.
INSERT IGNORE INTO db_purchase (
  id, purchase_code, reference_no, purchase_date, purchase_status, supplier_id, other_charges_input,
  other_charges_tax_id, other_charges_amt, discount_to_all_input, discount_to_all_type, tot_discount_to_all_amt,
  subtotal, round_off, grand_total, purchase_note, created_date, created_by, system_ip, system_name, status,
  paid_amount, return_bit, payment_status, warehouse_id, company_id, jenis_pembelian, payment_type,
  other_charges_input_type, faktur_pajak
) VALUES (870001, 'SYNTH-KONSINYASI-01', 'SYNTH-REF-03', '2026-12-01', 'Pending', 1, 0, 0, 0, 0, 'in_fixed', 0,
   1000, 0, 1000, 'Fixture konsinyasi', '2026-12-01', 'synthetic', '', '', 1, 0, '0', 'Unpaid', 0, 1, 'Konsinyasi', 'Cash', 'in_fixed', 0);
INSERT IGNORE INTO db_purchaseitems (
  id, purchase_id, purchase_status, item_id, purchase_qty, price_per_unit, tax_per, tax_type, discount_amt,
  tax_amt, total_cost, status, profit_margin_per, unit_sales_price, company_id, sales_price_pack, unit_perpack,
  price_pack, discount_type, tax_type_input, purchase_price
) VALUES (870001, 870001, 'Pending', 1, 1, 1000, 0, 'Inclusive', 0, 0, 1000, 1, 0, 0, 1, 0, 1, 0, 'in_fixed', 'in_fixed', 1000);
