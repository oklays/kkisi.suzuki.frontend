# Pengajuan Anggota KOSIPA

Desain ulang halaman `/console/kosipa/pengajuan-mobile` dan audit paritas terhadap KOSIPA lama untuk pengajuan pinjaman dan perubahan potongan simpanan.

| Dokumen | Isi | Status |
|---|---|---|
| [01-legacy-audit.md](01-legacy-audit.md) | Audit fungsi legacy | Ada |
| [02-feature-parity-matrix.md](02-feature-parity-matrix.md) | Perbandingan legacy dan native | Ada |
| [03-business-rules.md](03-business-rules.md) | Aturan bisnis terverifikasi | Ada |
| [04-status-lifecycle.md](04-status-lifecycle.md) | Transisi status | Ada |
| [05-ui-ux-specification.md](05-ui-ux-specification.md) | Spesifikasi tampilan | Ada |
| 06-query-performance-audit.md | Audit kueri | Belum ditulis |
| 07-database-optimization.md | Optimasi kueri dan indeks | Belum ditulis |
| [08-security-and-data-integrity.md](08-security-and-data-integrity.md) | RBAC, scope, konkurensi | Ada |
| [09-implementation-plan.md](09-implementation-plan.md) | Rencana kerja | Ada |
| [10-testing-report.md](10-testing-report.md) | Bukti pengujian | Ada |
| 11-performance-benchmark.md | Pengukuran sebelum dan sesudah | Belum diukur |
| [12-legacy-anomaly-register.md](12-legacy-anomaly-register.md) | Anomali legacy | Ada |
| 13-release-readiness.md | Kesiapan rilis dan rollback | Belum ditulis |
| 14-final-implementation-report.md | Laporan akhir | Belum ditulis |

## Status singkat

- Tampilan baru, filter, ringkasan, paginasi server, dan drawer detail sudah berjalan dan teruji di stack sintetis.
- Keputusan native yang aktif adalah tolak pengajuan pinjaman (belum dikonversi) serta setujui dan tolak pengajuan simpanan. Keduanya tetap tunduk pada izin `kosipa.request.decide`, ownership, dan fence legacy.
- Konversi pengajuan pinjaman menjadi dokumen pinjaman, jadwal angsuran, dan pencairan belum dibuat di native. Ini menunggu rekonsiliasi formula dan keputusan bisnis (lihat 02 dan 12).
- Pengajuan manual oleh admin tidak ditemukan sebagai workflow pada request legacy. Origination manual ada di modul produk pinjaman.
