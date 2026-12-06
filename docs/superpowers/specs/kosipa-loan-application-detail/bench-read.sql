-- Run only against the local staging replica. All writes below affect session-local temporary tables.
SELECT nik INTO @member FROM trans_pinjaman WHERE doc_status = 'APPROVED' AND status_bayar = 'BELUM LUNAS'
  AND nik IS NOT NULL AND nik <> '' GROUP BY nik ORDER BY COUNT(*) DESC, nik LIMIT 1;
SELECT doc_no INTO @doc FROM trans_pinjaman WHERE nik = @member AND doc_status = 'APPROVED' AND status_bayar = 'BELUM LUNAS' ORDER BY id DESC LIMIT 1;
CREATE TEMPORARY TABLE measure_loan LIKE trans_pinjaman;
INSERT INTO measure_loan SELECT * FROM trans_pinjaman;
CREATE TEMPORARY TABLE measure_schedule LIKE trans_pinjaman_dtl;
INSERT INTO measure_schedule SELECT * FROM trans_pinjaman_dtl;
CREATE TEMPORARY TABLE measure_request LIKE trans_pinjaman_pengajuan;
INSERT INTO measure_request SELECT * FROM trans_pinjaman_pengajuan;
SELECT doc_no INTO @request FROM measure_request ORDER BY id DESC LIMIT 1;
SELECT COUNT(*) AS active_headers FROM measure_loan WHERE nik = @member AND doc_status = 'APPROVED' AND status_bayar = 'BELUM LUNAS';
SELECT GROUP_CONCAT(QUOTE(doc_no)) INTO @docs FROM measure_loan WHERE nik = @member AND doc_status = 'APPROVED' AND status_bayar = 'BELUM LUNAS';
SET @plan = CONCAT('ANALYZE FORMAT=JSON SELECT doc_no,COUNT(*),SUM(pokok_cicilan),COUNT(pokok_cicilan) FROM measure_schedule WHERE doc_no IN (', @docs,
  ') AND nik_kar=@member AND status_cicilan=\'Belum Bayar\' GROUP BY doc_no');
PREPARE schedule_plan FROM @plan;
SELECT 'baseline' AS stage;
ANALYZE FORMAT=JSON SELECT id FROM measure_request WHERE doc_no=@request LIMIT 2;
ANALYZE FORMAT=JSON SELECT EXISTS(SELECT 1 FROM measure_loan WHERE doc_no=@doc);
ANALYZE FORMAT=JSON SELECT id, doc_no, jenis_pinjaman, plan_pinjaman, plan_angsuran FROM measure_loan
 WHERE nik=@member AND doc_status='APPROVED' AND status_bayar='BELUM LUNAS' ORDER BY doc_date DESC,id DESC;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
CREATE INDEX idx_loan_request_doc ON measure_request (doc_no);
CREATE INDEX idx_loan_review_doc ON measure_loan (doc_no);
CREATE INDEX idx_loan_review_active ON measure_loan (nik, doc_status, status_bayar, doc_date, id);
CREATE INDEX idx_loan_review_schedule ON measure_schedule (doc_no, nik_kar, status_cicilan);
SELECT 'indexed' AS stage;
ANALYZE FORMAT=JSON SELECT id FROM measure_request WHERE doc_no=@request LIMIT 2;
ANALYZE FORMAT=JSON SELECT EXISTS(SELECT 1 FROM measure_loan WHERE doc_no=@doc);
ANALYZE FORMAT=JSON SELECT id, doc_no, jenis_pinjaman, plan_pinjaman, plan_angsuran FROM measure_loan
 WHERE nik=@member AND doc_status='APPROVED' AND status_bayar='BELUM LUNAS' ORDER BY doc_date DESC,id DESC;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
EXECUTE schedule_plan;
DEALLOCATE PREPARE schedule_plan;
