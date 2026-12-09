-- Render into an isolated MariaDB fixture after creating the accounts.
-- Review the resolved account host and target with SHOW GRANTS before running tests.
GRANT SELECT ON kkisi_purchase_staging.db_company TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT (id, username, role_id, company_id, status, akses_lokasi)
  ON kkisi_purchase_staging.db_users TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_roles TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_permissions TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_tax TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_paymenttypes TO 'purchase_writer'@'__AUTH_HOST__';
-- The fixture uses these five-source reads to verify ledger/cache parity after a command.
GRANT SELECT ON kkisi_purchase_staging.db_stockentry TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_sales TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_salesitems TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_salesreturn TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_salesitemsreturn TO 'purchase_writer'@'__AUTH_HOST__';
-- D-06 closed-period check reads approved stock opname documents. D-01 ownership check reads the fence row.
GRANT SELECT ON kkisi_purchase_staging.db_inventory_so TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_inventory_so_dtl TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.nx_writer_fence TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_purchase TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (
  purchase_code, reference_no, purchase_date, purchase_status, supplier_id, other_charges_input,
  other_charges_tax_id, other_charges_amt, discount_to_all_input, discount_to_all_type,
  tot_discount_to_all_amt, subtotal, round_off, grand_total, purchase_note, paid_amount, return_bit,
  tgl_retur, payment_status, term_of_payment, jenis_pembelian, payment_type, other_charges_input_type,
  faktur_pajak
) ON kkisi_purchase_staging.db_purchase TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT, DELETE ON kkisi_purchase_staging.db_purchaseitems TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_purchasepayments TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_purchasereturn TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (return_code) ON kkisi_purchase_staging.db_purchasereturn TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_purchaseitemsreturn TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_supplier_payments TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_suppliers TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (purchase_due, purchase_return_due) ON kkisi_purchase_staging.db_suppliers TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.db_items TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (stock, price, purchase_price, sales_price, tax_id, tax_type, expire_date, expire)
  ON kkisi_purchase_staging.db_items TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT ON kkisi_purchase_staging.products TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (current_stock) ON kkisi_purchase_staging.products TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.nx_purchase_document TO 'purchase_writer'@'__AUTH_HOST__';
GRANT UPDATE (version, state, last_event_id) ON kkisi_purchase_staging.nx_purchase_document TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.nx_purchase_event TO 'purchase_writer'@'__AUTH_HOST__';
GRANT SELECT, INSERT ON kkisi_purchase_staging.nx_purchase_command TO 'purchase_writer'@'__AUTH_HOST__';
