# Laporan implementasi

## A. Status

Detail pengajuan, simulasi baca-saja dan penolakan native terpasang di checkout lokal. Tombol **Proses Pengajuan** membuka workflow Konfirmasi di KOSIPA Lama untuk pengajuan yang memenuhi syarat. **NOT READY FOR PRODUCTION** untuk acceptance penuh yang mensyaratkan konfirmasi, konversi dan efek payroll native.

## B–F. Perubahan alur

Audit menemukan dua peristiwa terpisah. Konfirmasi pengajuan di legacy menulis POSTING dan membuat dokumen. Persetujuan dokumen, pembuatan atau perubahan kewajiban, serta pencairan berlangsung di workflow pinjaman. Penggantian drawer memakai ID row dan mempertahankan filter daftar. Halaman menampilkan data asli, kalkulasi sementara dan dokumen hasil secara terpisah. Penolakan menggunakan endpoint native, status, stamp petugas dan ledger yang sudah ada. [Audit sumber](02-legacy-functional-audit.md), [navigasi](05-dedicated-page-routing.md), [status dan keputusan](07-approval-rejection-workflow.md), [screenshot](10-testing-report.md).

## G. Paritas fungsi

| Fungsi | Hasil |
|---|---|
| Daftar, filter, riwayat penelusuran, deep link | Halaman baru memakai ID dan filter URL; daftar Simpanan tetap memakai drawer. |
| Data pengajuan, anggota, master, status, data pencairan | Ditampilkan dari sumber yang diperiksa, termasuk nilai hilang dan akses payroll/PII. |
| Semua field editable yang pernah terlihat pada legacy | Nominal dan tenor editable sesuai grant. Gaji, suku bunga, biaya, pembiayaan, tempo, metode dan keterangan tampil sebagai data sumber. Legacy mengizinkan sebagian field diubah, sedangkan jalur review menjaga kebijakan master dan snapshot anggota. |
| Flat dan Anuitas, jadwal, biaya, potongan, reset | Kalkulasi server. Tanggal angsuran dan pencairan bersih membutuhkan data aktual yang tidak tersedia sebelum pemrosesan. Acuan 70% informatif. |
| Pinjaman aktif | Header aktif beserta agregat cicilan yang belum dibayar. Header tanpa detail dan cicilan pokok nol tetap dipertahankan. |
| Kelayakan | Status anggota dan validasi batas master tersedia. Aturan kelayakan final, payroll lintas tipe, dan override belum diverifikasi. |
| Dokumen/lampiran | Metadata lampiran dari row asli, rujukan ke kartu pinjaman jika dokumen tercatat. Pengelolaan berkas legacy dan cetak permohonan asli belum dipindahkan. |
| Tolak | Dapat dijalankan jika hak, status dan fence aktif. Alasan, waktu, identitas petugas dan status tersimpan. |
| Konfirmasi, pembuatan dokumen, jadwal persisted | Proses Pengajuan membuka Konfirmasi legacy. Pembuatan dokumen dan jadwal belum dipindahkan ke writer native. |
| Persetujuan dokumen dan pencairan | Tetap pada workflow dokumen pinjaman yang sudah ada. |
| Rollover, pemblokiran angsuran dan aturan biaya final | Belum dapat diverifikasi untuk konversi native. Rollover tercatat ditampilkan pada dokumen hasil bila tersedia. |
| Histori native lengkap | Stamp yang ada pada permohonan ditampilkan. Detail ledger lintas keputusan belum diekspos. |
| Hapus, pembukaan ulang, reversal, bulk | Jalur legacy tertentu ditemukan. Penghapusan fisik dan perubahan status arbitrer tidak diadopsi. Pembukaan ulang/reversal memerlukan workflow koreksi tersendiri. |

## H–K. Bukti

- Pencarian jadwal berubah dari `JOIN` masa depan dengan `GROUP BY` non-deterministik menjadi agregasi atas semua header aktif yang cocok. Rencana sebelum/sesudah dan hasil identik pada 20 pembacaan tersedia. [Query](08-database-query-optimization.md), [benchmark](11-performance-benchmark.md).
- Rp1.000.000, empat bulan, Flat 1% merekonsiliasi Rp260.000 per angsuran dan Rp1.040.000 total. Data kalkulasi yang akan ditulis ke loan membutuhkan definisi view yang asli. [Rekonsiliasi](06-loan-simulation-engine.md).
- Pelaksanaan DB, browser, build, dan kasus yang belum diuji dilaporkan di [laporan uji](10-testing-report.md).

## L. Berkas

| Kelompok | Berkas |
|---|---|
| Rute dan UI | `apps/web/src/app/console/kosipa/pengajuan-mobile/page.tsx`, `pinjaman/[applicationId]/{page,loading,not-found}.tsx`, `pinjaman/[applicationId]/loan-application.css`, `LoanApplicationDetail.tsx`, `MemberRequestDetailTrigger.tsx` |
| HTTP dan database | `api/kosipa/member-requests/loan/[id]/simulation/route.ts`, `kosipa-command-http.ts`, `kosipa-loan-application-review.ts`, `kosipa-member-request.repository.ts` |
| Domain dan aplikasi | `packages/domain/package.json`, `packages/domain/src/kosipa/loan-application-review.ts`, `packages/application/src/kosipa/commands/member-request.ts` |
| Uji | `kosipa-loan-application-review.test.mjs`, `console-shell.test.mjs`, `kosipa-member-request-db.test.mjs`, `kosipa-member-request-browser.mjs` |
| Dokumen | Direktori ini, termasuk SQL indeks dan dua skrip benchmark. |

## M–N. Pekerjaan konversi dan keputusan rilis

View Flat dan Anuitas di staging hanya memuat stub. Konversi belum memiliki rekonsiliasi nilai tertulis, serah terima kepemilikan writer dan uji bersamaan dengan legacy, atau hasil payroll atas pinjaman yang benar-benar dibuat. Untuk menutup acceptance penuh, perlu definisi otoritatif view, aturan kelayakan dan cutover single-writer, lalu rehearsal konversi, penomoran, jadwal, rollback dan pembaca payroll pada database terisolasi. DDL indeks disiapkan untuk penerapan setelah menguji skema target. Status rilis pekerjaan ini **NOT READY FOR PRODUCTION**.

## O. Git

Branch `master-dev`, baseline `babaae60`. Perubahan implementasi dan dokumen berada di working tree. Tidak ada commit, push, merge, deployment, atau perubahan data finansial produksi dari pekerjaan ini.
