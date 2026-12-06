# Query dan optimasi

| Baca | Bentuk query | Masalah dan perbaikan |
|---|---|---|
| Header dan keberadaan loan | PK `id`, `EXISTS` per hasil tunggal untuk nomor ganda dan dokumen hasil | Membuka satu hasil tanpa membutuhkan pencarian seluruh daftar. Lookup referensi dapat dipercepat dengan indeks `doc_no`. |
| Profil, gaji, metadata, dan master | Lookup NIK dengan literal dan `LIMIT 2`, metadata PK, lookup kode/nama master dan aturan mobile | Duplikasi yang ambigu tidak disembunyikan. Kolom gaji bernilai NULL pada query jika akses Payroll tidak tersedia. |
| Pinjaman aktif | Filter `nik`, `APPROVED`, `BELUM LUNAS`; kueri kedua agregat `SUM` dan `COUNT` atas doc_no header dan NIK | Menggantikan join jadwal masa depan dan `GROUP BY` non-deterministik. Satu query agregat untuk semua pinjaman aktif. |
| Dokumen hasil | Lookup by doc_no dan NIK, `LIMIT 2`, hanya jika ada kecocokan awal | Memisahkan keputusan dan pencairan dari pengajuan, dan menghindari lookup per baris aktif. |
| Penolakan | Lock request, cek fence dan versi, langkah guard dan ledger dalam satu transaksi | Mekanisme jalur existing. Tidak ada perubahan query tulis atau grant dari iterasi ini. |

Tidak ada N+1 pada detail, simulasi, atau tabel aktif. Detail tipikal dengan anggota dan jadwal menjalankan tujuh SELECT bisnis ditambah satu cek fence. Batas statement lima detik. Staging lokal belum mempunyai indeks untuk nomor dokumen dan lookup jadwal. Indeks diuji pada salinan tabel sementara dan disediakan untuk rollout yang ditinjau. [DDL indeks](indexes.review.sql), [benchmark](11-performance-benchmark.md).
