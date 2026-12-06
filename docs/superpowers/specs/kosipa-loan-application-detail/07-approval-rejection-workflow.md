# Keputusan pengajuan

| Operasi | Lifecycle dan efek |
|---|---|
| Tolak native | `OPEN → REJECTED`. Handler yang sudah berjalan mengecek akses dan identitas KOSIPA, grant, flag/ownership, fence, versi, keunikan referensi dan ketiadaan loan. Alasan, `ud`, `ud_usr`, status dan ledger disimpan atomik. Permohonan tetap dapat dibuka. |
| Pembaca anggota | Member PWA membaca `doc_status` dan `keterangan_riject` dari `trans_pinjaman_pengajuan` ketika data diambil ulang. Status yang tampil di Flutter aktif dan pengiriman notifikasi belum diuji. |
| Konfirmasi legacy | **Proses Pengajuan** membuka dialog tinjauan dan halaman legacy untuk dokumen yang sama. Setelah petugas memilih **Konfirmasi** di sana, `OPEN → POSTING` dan membuat `trans_pinjaman.doc_no` yang sama. Kasbon tidak membuat jadwal pada langkah ini. Produk lain melewati kalkulasi view dan jalur jadwal. |
| Persetujuan dokumen | Dilakukan pada workflow keputusan dokumen pinjaman. Persetujuan, pembuatan obligasi payroll dan pencairan memiliki efek serta status sendiri. |
| Konfirmasi/konversi native | Belum tersedia. Writer request hanya diberi hak baca untuk `trans_pinjaman`. Definisi view finansial dan aturan payroll blocking belum dapat dibuktikan. Perlu kontrak produk dan strategi single-writer yang diuji sebelum aktivasi. |

Tautan mengikuti `KOSIPA_LEGACY_BASE_URL` jika disetel. Produksi menggunakan `https://kosipa.kkisitb2.id/` sebagai nilai bawaan. Lingkungan lokal memerlukan URL legacy yang eksplisit. Dokumen harus unik, berstatus OPEN dan belum memiliki loan. Menu mobile legacy dan izin Posting akun KOSIPA tertaut harus aktif. Perubahan draft simulasi tetap berada di halaman tinjauan.

Percobaan ulang penolakan dengan payload yang sama menggunakan kunci idempotency yang sama saat hasil koneksi tidak diketahui. UI tetap berada pada halaman detail dan memuat ulang data otoritatif. [Use case dan guard](../../../../packages/application/src/kosipa/commands/member-request.ts), [transaksi](../../../../apps/web/src/infrastructure/db/kosipa-unit-of-work.ts), [reader Member PWA](../../../../apps/mobile_kkisi/src/server/kosipa/member.reader.ts#L209).
