# Database and inventory integrity architecture

## Live schema evidence

`evidence/production-schema.sql` contains the exact 24 successfully retrieved table definitions, including all columns/types/defaults, primary keys, indexes and foreign keys. `db_items_stock` and `db_rolepermissions` returned 1146 (not present); do not design around commented references to them. Legacy RBAC uses `db_permissions(role_id, permissions)` directly. All successfully inspected tables are InnoDB. No purchase/inventory/product triggers were visible to the inspected account. Ten routines were listed; `proc_stock_opname` exists but SHOW CREATE returned a null body. Its writer behavior remains unresolved and must be verified with appropriate definition visibility; no routine was executed.

The schema has logical relationships rather than enforced foreign keys for purchase core tables. Quantities/pack factors and db_items.stock are INT, purchase amounts largely DOUBLE(18,2), payment amounts DECIMAL(18,2), return-line total_cost DECIMAL(11,0). Legacy tables are mostly latin1; products is utf8mb4. Do not change types/encoding in the purchase rollout without a separate compatibility rehearsal. `created_time` often has ON UPDATE CURRENT_TIMESTAMP and cannot serve as immutable creation history or a reliable optimistic version.

## Entity responsibility and ownership

| Table | Actual purpose and principal logical relationships | Current source writers / readers |
|---|---|---|
| db_purchase | Commercial header; supplier_id→suppliers, company_id→company, warehouse_id→warehouse (not enforced/used) | PHP Purchase, Purchase returns mutate grand_total; Reports reads; proposed Next.js writer only after fencing |
| db_purchaseitems | Header lines via purchase_id; product via item_id, tax via tax_id; purchase_qty int, unit_perpack int | PHP selection/edit/delete/finalize; Pos_model recompute reads header+line |
| db_purchasepayments | Supplier settlement entries, purchase_id→header; payment decimal | Purchase save/payment/delete; supplier helper and reports read |
| db_purchasereturn | Supplier return header, purchase_id→purchase; return_date/status/supplier/company | Purchase_return model CRUD; stock recompute/report readers |
| db_purchaseitemsreturn | Return lines via return_id; also purchase_id/product references | Return model; stock formula reads quantity by return header date |
| db_purchasepaymentsreturn | Supplier return settlement records | Return save/payment/delete and supplier-return due calculation |
| db_supplier_payments | Derived supplier payment projection, purchasepayment_id logical link | custom_helper::record_supplier_payment deletes/rebuilds; reports read; not a general ledger |
| db_suppliers | Company-scoped master, purchase_due/return_due cache, opening_balance | Suppliers and Purchase inline creation; payment/return recomputation; reports |
| db_items | Company-specific product identity, barcodes/SKU/unit, prices, stock cache/status_so | Items, import, POS/purchase/returns/opname helpers; Next.js adapters; mobile mappings |
| db_stockentry | Opening/adjustment ledger, qty/status/note; product/company logical refs | Items/import, Next.js opname; legacy recompute reads active entries |
| db_warehouse | Global name/contact/status master; no company column | Warehouse controller and Next.js inventory master; no balance dimension |
| db_company | Branch identity, document prefixes and active status | Company admin; Next.js uses row mutex; all scoped readers |
| db_units | Product unit label/master | Units admin / product display; conversion factor is stored on product/line |
| db_tax | Tax master, rate/type metadata | Tax admin, purchase/products/report calculation |
| db_sales / db_salesitems | Sales header/lines; Final from 2025 contributes negative stock | PHP POS, sales, mobile sales; Next.js checkout; purchase recompute reads |
| db_salesreturn / db_salesitemsreturn | Sales return header/lines from 2025 contribute positive stock | PHP sales return and Next.js sales return; recompute/report readers |
| db_inventory_so / db_inventory_so_dtl | Stock count documents, counted qty, adjustment and valuation | Legacy inventory approval edits count valuations; Next.js opname transaction posts db_stockentry and cache |
| products | Mobile/storefront product projection, code↔barcode and user_id↔company mapping | Pos_model updates current_stock, Items/import/mobile paths; other external writer ownership unverified |
| db_users / db_roles / db_permissions | Operator active/role/permissions; user/company session policy | Legacy admin/auth, Next.js session repository reads; no purchase-specific permission store needed |

Operational ownership in this table identifies source-capable writers, not a verified live production fence. A future purchase-specific grant cannot authorize unfenced use of these existing records.

## Column/index reference per table

Each table's complete definition is retained in the evidence SQL. Keys below are generated from live SHOW CREATE, not inferred from ORM mappings.


### `db_purchase`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `purchase_code varchar(50) NOT NULL`, `reference_no varchar(50) NOT NULL`, `purchase_date date NOT NULL`, `purchase_status varchar(50) NOT NULL`, `supplier_id int(11) NOT NULL`, `other_charges_input double(18,2) NOT NULL`, `other_charges_tax_id int(11) NOT NULL`, `other_charges_amt double(18,2) NOT NULL`, `discount_to_all_input double(18,2) NOT NULL`, `discount_to_all_type enum('in_percentage','in_fixed') NOT NULL`, `tot_discount_to_all_amt double(18,2) NOT NULL`, `subtotal double(18,2) NOT NULL`, `round_off double(18,2) NOT NULL DEFAULT 0.00`, `grand_total double(18,2) NOT NULL`, `purchase_note text NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `status int(11) NOT NULL`, `paid_amount double(18,2) NOT NULL`, `return_bit varchar(50) NOT NULL`, `tgl_retur date DEFAULT NULL`, `payment_status varchar(50) NOT NULL`, `warehouse_id int(11) NOT NULL`, `company_id int(11) NOT NULL`, `term_of_payment date DEFAULT NULL`, `jenis_pembelian varchar(50) NOT NULL`, `payment_type varchar(50) NOT NULL`, `other_charges_input_type enum('in_percentage','in_fixed') NOT NULL`, `faktur_pajak int(11) NOT NULL DEFAULT 0`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_purchaseitems`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `purchase_id int(11) NOT NULL`, `purchase_status varchar(50) NOT NULL`, `item_id int(11) NOT NULL`, `purchase_qty int(11) NOT NULL`, `price_per_unit double(18,2) NOT NULL`, `expire_date date DEFAULT NULL`, `tax_id int(11) DEFAULT NULL`, `tax_amt double(18,2) DEFAULT NULL`, `tax_per double(18,2) NOT NULL`, `tax_type varchar(100) DEFAULT NULL`, `unit_discount_per decimal(18,2) DEFAULT NULL`, `discount_amt double(18,2) DEFAULT NULL`, `unit_total_cost double(18,2) DEFAULT NULL`, `total_cost double(18,2) DEFAULT NULL`, `status int(11) NOT NULL`, `profit_margin_per double(18,2) NOT NULL`, `unit_sales_price double(18,2) NOT NULL`, `company_id int(11) NOT NULL`, `sales_price_pack double(18,2) NOT NULL`, `unit_perpack int(11) NOT NULL`, `price_pack decimal(18,2) NOT NULL`, `discount_type enum('in_percentage','in_fixed') NOT NULL`, `tax_type_input enum('in_percentage','in_fixed') NOT NULL`, `purchase_price double(18,2) DEFAULT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_purchasepayments`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `purchase_id int(11) NOT NULL`, `payment_date datetime NOT NULL`, `payment_type varchar(50) NOT NULL`, `payment decimal(18,2) NOT NULL`, `payment_note text NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_purchasereturn`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `purchase_id int(11) NOT NULL`, `return_code varchar(50) NOT NULL`, `reference_no varchar(50) NOT NULL`, `return_date date NOT NULL`, `return_status varchar(100) NOT NULL`, `supplier_id int(11) NOT NULL`, `other_charges_input decimal(18,2) DEFAULT NULL`, `other_charges_tax_id int(11) DEFAULT NULL`, `other_charges_amt decimal(18,2) DEFAULT NULL`, `discount_to_all_input decimal(18,2) DEFAULT NULL`, `discount_to_all_type decimal(18,2) DEFAULT NULL`, `tot_discount_to_all_amt decimal(18,2) DEFAULT NULL`, `subtotal decimal(18,2) NOT NULL`, `round_off decimal(18,2) DEFAULT NULL`, `grand_total decimal(18,2) NOT NULL`, `return_note text NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `status varchar(100) NOT NULL`, `profit_margin_per decimal(18,2) NOT NULL`, `unit_sales_price decimal(18,2) NOT NULL`, `payment_status varchar(50) NOT NULL`, `paid_amount decimal(18,2) NOT NULL`, `company_id int(11) NOT NULL`, `konsinyasi int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_purchaseitemsreturn`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `return_id int(11) NOT NULL`, `purchase_id int(11) NOT NULL`, `reference_no varchar(50) NOT NULL`, `return_date datetime NOT NULL`, `return_status varchar(50) NOT NULL`, `supplier_id int(11) NOT NULL`, `other_charges_input double(18,2) NOT NULL`, `other_charges_tax_id int(11) NOT NULL`, `other_charges_amt double(18,2) NOT NULL`, `discount_to_all_input double(18,2) NOT NULL`, `discount_to_all_type double(18,2) NOT NULL`, `tot_discount_to_all_amt double(18,2) NOT NULL`, `subtotal double(18,2) NOT NULL`, `round_off decimal(18,2) NOT NULL`, `grand_total double(18,2) NOT NULL`, `return_note text NOT NULL`, `item_id int(11) NOT NULL`, `return_qty int(11) NOT NULL`, `price_per_unit decimal(18,2) NOT NULL`, `tax_id int(11) DEFAULT NULL`, `tax_amt decimal(18,2) DEFAULT NULL`, `tax_type varchar(100) NOT NULL`, `unit_discount_per decimal(18,2) DEFAULT NULL`, `discount_amt decimal(18,2) DEFAULT NULL`, `unit_total_cost decimal(18,2) DEFAULT NULL`, `total_cost decimal(11,0) DEFAULT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`, `item_type varchar(50) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_purchasepaymentsreturn`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `purchase_id int(11) NOT NULL`, `return_id int(11) NOT NULL`, `payment_date decimal(10,0) NOT NULL`, `payment_type varchar(50) NOT NULL`, `payment decimal(18,2) NOT NULL`, `payment_note text DEFAULT NULL`, `created_date decimal(10,0) NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(0) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `status varchar(100) DEFAULT NULL`, `company_id int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_supplier_payments`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `supplier_id int(11) NOT NULL`, `purchasepayment_id int(11) NOT NULL`, `payment_date date NOT NULL`, `payment_type varchar(100) NOT NULL`, `payment decimal(18,2) NOT NULL`, `payment_note text NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_suppliers`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `supplier_name varchar(100) NOT NULL`, `person_name varchar(100) NOT NULL`, `supplier_code varchar(50) NOT NULL`, `mobile varchar(20) NOT NULL`, `phone varchar(20) NOT NULL`, `email varchar(100) NOT NULL`, `country_id int(11) NOT NULL`, `state_id int(11) NOT NULL`, `city varchar(100) NOT NULL`, `postcode varchar(50) NOT NULL`, `address text NOT NULL`, `opening_balance double NOT NULL`, `purchase_due double(18,2) NOT NULL`, `purchase_return_due double(18,2) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `gstin int(11) NOT NULL`, `tax_number int(11) NOT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_items`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `item_code varchar(100) NOT NULL`, `custom_barcode_pack varchar(100) NOT NULL`, `custom_barcode varchar(100) NOT NULL`, `item_name varchar(100) NOT NULL`, `category_id int(11) DEFAULT NULL`, `expire int(11) NOT NULL`, `item_image varchar(100) NOT NULL`, `unit_id int(11) DEFAULT NULL`, `brand_id int(11) DEFAULT NULL`, `description text NOT NULL`, `sku varchar(100) NOT NULL`, `hsn varchar(100) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `type varchar(50) NOT NULL`, `unit_perpack int(11) NOT NULL`, `price double(18,2) NOT NULL`, `price_pack double(18,2) NOT NULL`, `purchase_price double(18,2) NOT NULL`, `purchase_price_pack double(18,2) NOT NULL`, `sales_price double(18,2) NOT NULL`, `sales_price_pack double(18,2) NOT NULL`, `profit_margin double(18,2) NOT NULL`, `profit_margin_pack double(18,2) NOT NULL`, `alert_qty int(11) NOT NULL`, `stock int(11) NOT NULL`, `stock_in int(11) NOT NULL`, `stock_out int(11) NOT NULL`, `expire_date date DEFAULT NULL`, `tax_type enum('Inclusive','Exclusive') NOT NULL`, `tax_id int(11) NOT NULL DEFAULT 1`, `added_by varchar(50) DEFAULT NULL`, `company_id int(11) NOT NULL`, `konsinyasi int(11) NOT NULL`, `discount double(18,2) NOT NULL`, `discount_persen double(18,2) NOT NULL`, `status int(11) NOT NULL`, `lot_number varchar(50) NOT NULL`, `tax_amt double(18,2) NOT NULL`, `tax_persen double(18,2) NOT NULL`, `type_order int(11) NOT NULL`, `status_so int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_stockentry`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `entry_date datetime NOT NULL`, `item_id int(11) NOT NULL`, `qty int(11) NOT NULL`, `expire_date date DEFAULT NULL`, `company_id int(11) NOT NULL`, `status int(11) NOT NULL`, `note enum('Stok Awal','Rusak','Expired','Hilang','Penyesuaian') NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_warehouse`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `warehouse_name varchar(100) NOT NULL`, `mobile varchar(20) NOT NULL`, `email varchar(100) NOT NULL`, `status int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_company`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `category varchar(50) NOT NULL`, `company_name varchar(100) NOT NULL`, `company_person varchar(100) NOT NULL`, `company_website varchar(100) NOT NULL`, `mobile varchar(100) NOT NULL`, `phone varchar(50) NOT NULL`, `email varchar(100) NOT NULL`, `address varchar(100) NOT NULL`, `country varchar(100) NOT NULL`, `state varchar(100) NOT NULL`, `postcode varchar(100) NOT NULL`, `gst_no varchar(100) NOT NULL`, `vat_no varchar(100) NOT NULL`, `website varchar(100) NOT NULL`, `pan_no varchar(100) NOT NULL`, `bank_details varchar(100) NOT NULL`, `upi_id varchar(100) NOT NULL`, `company_logo varchar(100) NOT NULL`, `upi_code varchar(50) NOT NULL`, `city varchar(100) NOT NULL`, `status int(11) NOT NULL`, `category_init varchar(100) NOT NULL`, `item_init varchar(100) NOT NULL`, `supplier_init varchar(100) NOT NULL`, `purchase_init varchar(100) NOT NULL`, `purchase_return_init varchar(100) NOT NULL`, `customer_init varchar(100) NOT NULL`, `sales_init varchar(100) NOT NULL`, `sales_return_init varchar(100) NOT NULL`, `expense_init varchar(100) NOT NULL`, `sales_terms_and_conditions varchar(100) NOT NULL`, `sms_status int(11) NOT NULL`, `printer varchar(100) DEFAULT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_units`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `unit_name varchar(100) NOT NULL`, `description text NOT NULL`, `status int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_tax`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `tax_name varchar(100) NOT NULL`, `tax double(11,2) NOT NULL`, `group_bit varchar(100) DEFAULT NULL`, `subtax_ids int(11) NOT NULL`, `status int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_sales`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `sales_code varchar(50) NOT NULL`, `customer_id int(11) unsigned NOT NULL`, `nik_kar varchar(50) NOT NULL`, `customer_name varchar(100) NOT NULL`, `paid_amount decimal(18,2) NOT NULL`, `grand_total double(18,2) NOT NULL`, `sales_status varchar(50) NOT NULL`, `sales_date date NOT NULL`, `discount_to_all_input decimal(18,2) DEFAULT NULL`, `discount_to_all_type varchar(50) DEFAULT 'in_percentage'`, `tot_discount_to_all_amt double(18,2) DEFAULT NULL`, `other_charges_input decimal(18,2) DEFAULT NULL`, `other_charges_amt double(18,2) DEFAULT NULL`, `other_charges_tax_id int(11) DEFAULT NULL`, `subtotal_hpp decimal(18,2) NOT NULL`, `subtotal decimal(18,2) NOT NULL`, `round_off double(18,2) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `created_by varchar(100) NOT NULL`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `pos int(11) NOT NULL`, `status int(11) NOT NULL`, `payment_status varchar(50) NOT NULL`, `return_bit varchar(50) NOT NULL`, `reference_no varchar(50) NOT NULL`, `sales_note text DEFAULT NULL`, `company_id int(11) NOT NULL`, `term_of_payment date DEFAULT NULL`, `payment_type varchar(50) NOT NULL DEFAULT 'Cash'`, `id_kasir int(11) NOT NULL`, `id_buka_kasir int(11) NOT NULL`, `type_order int(11) NOT NULL`, `biaya double(18,2) DEFAULT NULL`, `refund double(18,2) DEFAULT NULL`, `ppob int(11) NOT NULL`, `ppob_type varchar(50) DEFAULT NULL`, `status_ppob varchar(100) DEFAULT NULL`, `admin double(18,2) NOT NULL`, `post_method varchar(50) DEFAULT NULL`, `jw int(11) NOT NULL`, `in_proses int(11) NOT NULL`, `tr_id bigint(20) DEFAULT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`; `KEY `idx_sales_code` (`sales_code`)`.

### `db_salesitems`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `sales_id int(11) NOT NULL`, `customer_id int(11) DEFAULT NULL`, `item_id int(11) NOT NULL`, `barcode varchar(50) NOT NULL`, `sales_code varchar(50) NOT NULL DEFAULT ''`, `sales_status varchar(50) NOT NULL`, `sales_qty int(11) NOT NULL`, `description text NOT NULL`, `purchase_price decimal(18,2) NOT NULL`, `purchase_price_pack decimal(18,2) NOT NULL`, `price_per_unit double(18,2) NOT NULL`, `price_per_pack double(18,2) NOT NULL`, `tax_id int(11) NOT NULL`, `tax_amt double(18,2) DEFAULT NULL`, `tax_type varchar(50) NOT NULL`, `discount_type varchar(50) NOT NULL`, `discount_input double(18,2) NOT NULL`, `discount_amt double(18,2) NOT NULL`, `unit_total_cost double(18,2) NOT NULL`, `total_cost double(18,2) NOT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`, `item_type varchar(50) NOT NULL`, `id_kasir int(11) DEFAULT NULL`, `id_buka_kasir int(11) DEFAULT NULL`, `nomor_tujuan varchar(50) DEFAULT NULL`, `nama_tujuan varchar(50) DEFAULT NULL`, `daya_meter varchar(50) DEFAULT NULL`, `ppob_type varchar(50) DEFAULT NULL`, `ppob_operator varchar(50) DEFAULT NULL`, `ppob_sn varchar(50) DEFAULT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`; `KEY `idx_sales_id` (`sales_id`)`.

### `db_salesreturn`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `return_code varchar(50) NOT NULL`, `return_date datetime NOT NULL`, `customer_id int(11) NOT NULL`, `reference_no varchar(50) NOT NULL`, `grand_total double(18,2) NOT NULL`, `paid_amount double(18,2) NOT NULL`, `sales_id int(11) DEFAULT NULL`, `other_charges_amt double(18,2) NOT NULL`, `tot_discount_to_all_amt double(18,2) NOT NULL`, `return_status varchar(50) NOT NULL`, `pos varchar(50) NOT NULL`, `payment_status int(11) NOT NULL`, `other_charges_input decimal(18,2) DEFAULT NULL`, `other_charges_tax_id int(11) DEFAULT NULL`, `discount_to_all_input decimal(18,2) NOT NULL`, `subtotal double(18,2) NOT NULL`, `return_note text NOT NULL`, `round_off double(18,2) NOT NULL`, `created_by varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `system_ip varchar(50) NOT NULL`, `system_name varchar(100) NOT NULL`, `status int(11) NOT NULL`, `company_id int(11) NOT NULL`, `discount_to_all_type varchar(50) NOT NULL`, `payment_type varchar(50) NOT NULL`, `id_kasir int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_salesitemsreturn`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `sales_id int(11) NOT NULL`, `return_id int(11) NOT NULL`, `reference_no varchar(50) NOT NULL`, `return_date datetime NOT NULL`, `return_status varchar(50) NOT NULL`, `customer_id int(11) NOT NULL`, `price_per_unit double(18,2) NOT NULL`, `purchase_price decimal(18,2) NOT NULL`, `other_charges_input decimal(18,2) NOT NULL`, `other_charges_tax_id int(11) NOT NULL`, `other_charges_amt double(18,2) NOT NULL`, `discount_to_all_input decimal(18,2) NOT NULL`, `discount_to_all_type varchar(50) NOT NULL`, `tot_discount_to_all_amt double(18,2) NOT NULL`, `subtotal double(18,2) NOT NULL`, `discount_amt double(18,2) DEFAULT NULL`, `discount_input decimal(18,2) NOT NULL`, `discount_type varchar(50) DEFAULT NULL`, `tax_amt double(18,2) NOT NULL`, `tax_type varchar(50) NOT NULL`, `tax_id int(11) NOT NULL`, `round_off double(18,2) NOT NULL`, `unit_total_cost double(18,2) NOT NULL`, `total_cost double(18,2) DEFAULT NULL`, `grand_total double(18,2) NOT NULL`, `return_note text NOT NULL`, `return_qty int(11) NOT NULL`, `item_id int(11) NOT NULL`, `company_id int(11) NOT NULL`, `description text NOT NULL`, `status int(11) NOT NULL`, `item_type varchar(50) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_inventory_so`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `doc_no varchar(50) NOT NULL`, `periode varchar(50) NOT NULL`, `periode_bl varchar(50) DEFAULT NULL`, `periode_th int(11) NOT NULL`, `doc_date_start date DEFAULT NULL`, `doc_date_end date DEFAULT NULL`, `doc_status int(11) NOT NULL`, `doc_remarks text NOT NULL`, `company_id int(11) NOT NULL`, `created_by varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_inventory_so_dtl`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `so_id int(11) NOT NULL`, `item_id int(11) NOT NULL`, `barcode varchar(50) NOT NULL`, `nama_barang varchar(100) NOT NULL`, `qty_system int(11) NOT NULL`, `qty_actual int(11) NOT NULL`, `qty_adjust int(11) NOT NULL`, `purchase_price double(18,2) NOT NULL`, `sub_total double(18,2) NOT NULL`, `note text NOT NULL`, `created_by varchar(100) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()`, `status int(11) NOT NULL`, `konsinyasi int(11) NOT NULL`, `expire date NOT NULL`, `item_type varchar(50) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `products`

**Columns:** `id bigint(20) unsigned NOT NULL AUTO_INCREMENT`, `code varchar(100) DEFAULT NULL`, `code_pack varchar(100) DEFAULT NULL`, `added_by varchar(191) DEFAULT NULL`, `user_id bigint(20) DEFAULT NULL`, `name varchar(80) DEFAULT NULL`, `slug varchar(120) DEFAULT NULL`, `product_type varchar(20) NOT NULL DEFAULT 'physical'`, `category_ids varchar(80) DEFAULT NULL`, `brand_id bigint(20) DEFAULT NULL`, `unit varchar(191) NOT NULL DEFAULT 'Pcs'`, `min_qty int(11) NOT NULL DEFAULT 1`, `refundable tinyint(1) NOT NULL DEFAULT 1`, `digital_product_type varchar(30) DEFAULT NULL`, `digital_file_ready varchar(191) DEFAULT NULL`, `images longtext DEFAULT NULL`, `thumbnail varchar(255) DEFAULT NULL`, `featured varchar(255) DEFAULT NULL`, `flash_deal varchar(255) DEFAULT NULL`, `video_provider varchar(30) DEFAULT NULL`, `video_url varchar(150) DEFAULT NULL`, `colors varchar(150) DEFAULT NULL`, `variant_product tinyint(1) NOT NULL`, `attributes varchar(255) DEFAULT NULL`, `choice_options text DEFAULT NULL`, `variation text DEFAULT NULL`, `published tinyint(1) NOT NULL DEFAULT 0`, `unit_price double(18,2) NOT NULL`, `purchase_price double(18,2) NOT NULL`, `tax double(18,2) NOT NULL DEFAULT 0.00`, `tax_type varchar(80) DEFAULT NULL`, `discount double(18,2) NOT NULL DEFAULT 0.00`, `discount_type varchar(80) DEFAULT NULL`, `current_stock int(11) DEFAULT NULL`, `details text DEFAULT NULL`, `free_shipping tinyint(1) NOT NULL DEFAULT 0`, `attachment varchar(191) DEFAULT NULL`, `created_at timestamp NULL DEFAULT NULL`, `updated_at timestamp NULL DEFAULT NULL`, `status tinyint(1) NOT NULL DEFAULT 1`, `featured_status tinyint(1) NOT NULL DEFAULT 1`, `meta_title varchar(191) DEFAULT NULL`, `meta_description varchar(191) DEFAULT NULL`, `meta_image varchar(191) DEFAULT NULL`, `request_status tinyint(1) NOT NULL DEFAULT 0`, `denied_note varchar(191) DEFAULT NULL`, `shipping_cost double(8,2) NOT NULL`, `multiply_qty tinyint(1) NOT NULL`, `temp_shipping_cost double(8,2) NOT NULL`, `is_shipping_cost_updated tinyint(1) NOT NULL`, `ppob int(11) NOT NULL`, `ppob_operator varchar(100) DEFAULT NULL`, `ppob_type varchar(50) DEFAULT NULL`, `masa_aktif enum('','Harian','Mingguan','Bulanan') DEFAULT NULL`, `paket_data int(11) NOT NULL COMMENT 'KUOTA'`, `expire_date date DEFAULT NULL`, `konsinyasi int(11) DEFAULT NULL`, `unit_perpack int(11) DEFAULT NULL`, `profit_margin double(11,2) unsigned NOT NULL`, `minimum_order_qty int(11) NOT NULL DEFAULT 1`, `admin double(8,2) NOT NULL`, `driver_emoney int(11) NOT NULL`, `komisi double(8,2) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_users`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `username varchar(100) NOT NULL`, `nik_account varchar(50) NOT NULL`, `email varchar(100) NOT NULL`, `role_id int(11) NOT NULL`, `company_id int(11) NOT NULL`, `akses_lokasi int(11) DEFAULT NULL`, `fullname varchar(100) NOT NULL`, `password text NOT NULL`, `mobile varchar(50) NOT NULL`, `status int(11) NOT NULL`, `cd_usr int(11) NOT NULL`, `created_date date NOT NULL`, `created_time timestamp NULL DEFAULT NULL`, `created_by varchar(100) NOT NULL`, `updated_date date NOT NULL`, `updated_time timestamp NULL DEFAULT NULL`, `profile_picture varchar(100) NOT NULL`, `system_ip varchar(100) DEFAULT NULL`, `system_name varchar(100) DEFAULT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_roles`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `role_name varchar(100) NOT NULL`, `description text NOT NULL`, `status int(11) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

### `db_permissions`

**Columns:** `id int(11) NOT NULL AUTO_INCREMENT`, `role_id int(11) NOT NULL`, `permissions varchar(100) NOT NULL`.

**Keys/relationships enforced by DB:** `PRIMARY KEY (`id`) USING BTREE`.

## Verified ERD (logical edges; no implied foreign-key enforcement)

```mermaid
erDiagram
 db_company ||--o{ db_purchase : company_id
 db_suppliers ||--o{ db_purchase : supplier_id
 db_warehouse ||--o{ db_purchase : unused_warehouse_id
 db_purchase ||--o{ db_purchaseitems : purchase_id
 db_items ||--o{ db_purchaseitems : item_id
 db_tax ||--o{ db_purchaseitems : tax_id
 db_units ||--o{ db_items : unit_id
 db_purchase ||--o{ db_purchasepayments : purchase_id
 db_purchase ||--o{ db_purchasereturn : purchase_id
 db_purchasereturn ||--o{ db_purchaseitemsreturn : return_id
 db_items ||--o{ db_purchaseitemsreturn : item_id
 db_purchasereturn ||--o{ db_purchasepaymentsreturn : return_id
 db_suppliers ||--o{ db_supplier_payments : supplier_id
 db_items ||--o{ db_stockentry : item_id
 db_sales ||--o{ db_salesitems : sales_id
 db_items ||--o{ db_salesitems : item_id
 db_salesreturn ||--o{ db_salesitemsreturn : return_id
 db_items ||--o{ db_salesitemsreturn : item_id
 db_inventory_so ||--o{ db_inventory_so_dtl : so_id
 db_items ||--o{ db_inventory_so_dtl : item_id
 db_roles ||--o{ db_permissions : role_id
 db_roles ||--o{ db_users : role_id
```

## Stock truth, scopes and secondary projection

Deployed `Pos_model.php:1033–1118` computes, for a globally identified item ID:

```text
stock cache = SUM(db_stockentry.qty WHERE status=1)
            + SUM(purchaseitems.purchase_qty WHERE purchase header Received AND YEAR(purchase_date)>=2025)
            + SUM(salesitemsreturn.return_qty WHERE YEAR(return header date)>=2025)
            - SUM(purchaseitemsreturn.return_qty WHERE YEAR(return header date)>=2025)
            - SUM(salesitems.sales_qty WHERE sale header Final AND YEAR(sales_date)>=2025)
```

The helper does not scope these aggregates by company, does not filter child purchase_status/status, and does not filter return headers by a final/received status. It writes `db_items.stock WHERE id`, then updates every products match on code and user_id if any exists. Item IDs are globally primary-keyed; the omission still requires rejecting cross-company line references at each writer. The observed zero company mismatches does not prove the helper is safely authorized.

**Authoritative recompute inputs are these five record families; `db_items.stock` is the operational read cache.** They are not a clean immutable ledger: records can be edited/deleted, missing products exist, and the 2025 cutoff may depend on earlier opening snapshots. Stock truth can therefore be specified, but current correctness of every cached balance cannot be certified. No purchase-to-stockentry one-to-one row is expected: counting absence of a stockentry as a missing purchase receipt would be a false anomaly. Current stock alone cannot establish whether a historical purchase was applied once.

All 5,882 headers have warehouse_id=0, and db_warehouse has zero rows. Product stock is one balance per company-owned product ID, not per warehouse. Introducing per-warehouse receiving would require a separate business/schema migration across sales, transfers and opname; it is not a purchase-only enhancement. Company_id is the viable receiving destination for this scope. Branch-specific products with identical barcodes are distinct IDs.

## Inventory writer map and concurrency boundary

| Writer family | Source evidence | Integration risk / required gate |
|---|---|---|
| Legacy POS, Sales, mobile sale | `Pos_model` recompute callers; `Sales_model` ~320/538; `Sales_mobile_model` ~318 | Unlocked absolute recompute can overwrite concurrent modern delta |
| Legacy purchase and supplier return | `Purchase_model` ~480/629; `Purchase_returns_model` ~339/555/701 | Header/list editing changes counted sources before final save |
| Legacy sales return | `Sales_return_model` ~282/519 | Same recompute/write race |
| Product maintenance and stock entries | `Items_model` stock_entry/create/edit/delete; `Items` ~375/517/530 | Some apparently read-like item/search paths recompute and write stock |
| Imports | `Import.php` item/opening-stock and SO import paths ~485/538/1099/1136 | Must fence import/background routes, not just purchase menu |
| Legacy opname | `Inventory_model::get_items_info` recomputes cache; `Inventory::approve` changes SO document/valuation data | Legacy approval is not equivalent to modern stock posting; inspect proc and all callers |
| PPOB balance item | `Pos_model` ~1023 writes stock for SALDOPPOB | Exclude virtual/PPOB items from goods purchasing unless separately authorized |
| Modern checkout | `prisma-pos.repository.ts` ~56–171: branch/identity/item locks, guarded atomic decrement, sale source writes | Reuse deterministic ordering and ledger visibility |
| Modern sales return | `prisma-sales-return.repository.ts` ~154–267: transaction + stock increment + counted return lines | Existing retry/idempotency patterns need purchase-specific payload comparison |
| Modern opname | `prisma-inventory.repository.ts` ~81–103/235–268 | Company lock, item SO locks, db_stockentry + absolute counted stock update |
| Modern product add/edit/adjust | `prisma-product-add.repository.ts` ~67–78 writes initial stock plus a Stok Awal source; `prisma-product-edit.repository.ts::adjust` ~90–104 writes delta stockentry then guarded target stock in one transaction | Adjustment must join the same lock/fence/regression manifest; product price/pack ownership overlaps purchase |
| Warehouse distribution/receiving | `toko-stock-applier.ts`, memory/synthetic adapters | Not wired; must remain inactive until independent Gudang decisions resolved |
| Stored procedure / external mobile/jobs | proc_stock_opname body unavailable; products readers/writers outside inspected app | Owner inventory, grants and execution/caller evidence required |

No new cache-only stock writer or independent purchase balance is proposed. The safe options and required fence are in `decisions.md` and `design.md`.
