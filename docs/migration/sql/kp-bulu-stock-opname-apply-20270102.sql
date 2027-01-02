-- Kp. Bulu (company_id 2): menerapkan hasil stock opname dokumen 174 dan 178 ke stok.
-- Kedua dokumen berstatus disetujui (doc_status = 1) lewat aplikasi lama, tetapi stok dan kunci produk tidak ikut diperbarui.
-- Jalankan SEKALI, seluruh file sekaligus, di database n1608204_smart_kopkar. Aman bila terulang: eksekusi kedua tidak mengubah apa pun.
-- Stok = stok saat ini + selisih hitung, sehingga barang masuk dan penjualan setelah hitung tetap terjaga.
-- 22 produk di bawah tidak ditambah selisih: kelebihan hitungnya diduga barang yang penerimaannya baru diinput setelah hitung.

START TRANSACTION;

DROP TEMPORARY TABLE IF EXISTS tmp_so_apply;
CREATE TEMPORARY TABLE tmp_so_apply (item_id INT NOT NULL, delta INT NOT NULL) ENGINE=InnoDB;

SELECT COUNT(*) AS dokumen_dikunci FROM (SELECT id FROM db_inventory_so WHERE id IN (174,178) AND company_id = 2 FOR UPDATE) AS d;
SELECT COUNT(*) AS produk_dikunci FROM (SELECT i.id FROM db_items i JOIN db_inventory_so_dtl l ON l.item_id = i.id
  WHERE l.so_id IN (174,178) AND i.company_id = 2 FOR UPDATE) AS p;

INSERT INTO tmp_so_apply (item_id, delta)
SELECT l.item_id, IF(l.item_id IN (9552,9632,9737,9758,9774,10836,10953,11205,11534,11581,12093,12101,12159,12182,12809,13913,15419,15420,20657,21013,21014,21016), 0, l.qty_adjust)
FROM db_inventory_so s JOIN db_inventory_so_dtl l ON l.so_id = s.id
WHERE s.id IN (174,178) AND s.company_id = 2 AND s.doc_status = 1 AND s.doc_remarks NOT LIKE '%[Stok diperbarui%';

-- Semua syarat harus terpenuhi; bila tidak, tidak ada yang ditulis.
SET @baris = (SELECT COUNT(*) FROM tmp_so_apply);
SET @unik = (SELECT COUNT(DISTINCT item_id) FROM tmp_so_apply);
SET @cocok = (SELECT COUNT(*) FROM tmp_so_apply t JOIN db_items i ON i.id = t.item_id AND i.company_id = 2);
SET @minus = (SELECT COUNT(*) FROM tmp_so_apply t JOIN db_items i ON i.id = t.item_id WHERE i.stock + t.delta < 0);
SET @draft_lain = (SELECT COUNT(*) FROM tmp_so_apply t JOIN db_inventory_so_dtl l ON l.item_id = t.item_id
  JOIN db_inventory_so s ON s.id = l.so_id WHERE s.company_id = 2 AND s.doc_status = 0);
SET @ok = IF(@baris = 1546 AND @unik = 1546 AND @cocok = 1546 AND @minus = 0 AND @draft_lain = 0, 1, 0);
SET @disesuaikan = (SELECT COUNT(*) FROM tmp_so_apply WHERE delta <> 0);
SET @pcs = (SELECT COALESCE(SUM(delta), 0) FROM tmp_so_apply);
SET @waktu = CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+07:00');

INSERT INTO db_stockentry (entry_date, item_id, qty, expire_date, company_id, status, note)
SELECT @waktu, i.id, t.delta, i.expire_date, 2, 1, 'Penyesuaian'
FROM tmp_so_apply t JOIN db_items i ON i.id = t.item_id WHERE @ok = 1 AND t.delta <> 0;

UPDATE db_items i JOIN tmp_so_apply t ON t.item_id = i.id
SET i.stock = i.stock + t.delta, i.status_so = 0
WHERE @ok = 1 AND i.company_id = 2;

UPDATE db_inventory_so SET doc_remarks = CONCAT(doc_remarks, '\n[Stok diperbarui pada ', @waktu, ']')
WHERE @ok = 1 AND id IN (174,178) AND company_id = 2;

COMMIT;

SELECT IF(@ok = 1, 'BERHASIL', 'TIDAK ADA YANG DIUBAH') AS hasil, @baris AS baris, @cocok AS produk_cocok, @minus AS stok_minus, @draft_lain AS draft_lain,
  @disesuaikan AS produk_disesuaikan, @pcs AS total_pcs,
  (SELECT COUNT(*) FROM db_items i JOIN db_inventory_so_dtl l ON l.item_id = i.id WHERE l.so_id IN (174,178) AND i.company_id = 2 AND i.status_so = 1) AS masih_terkunci;
