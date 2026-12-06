-- Optional MariaDB index rollout. Compare SHOW INDEX and EXPLAIN on the intended database before applying.
-- Rehearsed against session-local copies of kkisi_staging. No shared-table DDL was applied.
CREATE INDEX IF NOT EXISTS idx_loan_request_doc ON trans_pinjaman_pengajuan (doc_no);
CREATE INDEX IF NOT EXISTS idx_loan_review_doc ON trans_pinjaman (doc_no);
CREATE INDEX IF NOT EXISTS idx_loan_review_active ON trans_pinjaman (nik, doc_status, status_bayar, doc_date, id);
CREATE INDEX IF NOT EXISTS idx_loan_review_schedule ON trans_pinjaman_dtl (doc_no, nik_kar, status_cicilan);
