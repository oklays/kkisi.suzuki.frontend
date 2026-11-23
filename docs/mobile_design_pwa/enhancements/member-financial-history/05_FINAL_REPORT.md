# Status implementasi dan kesiapan rilis

| WS | Pekerjaan | Status | Bukti |
|---|---|---|---|
| WS-01 | Periode dan rekonsiliasi bulanan | PASS | Filter kasir dan daring diuji pada pergantian bulan. Fixture kredit merekonsiliasi Rp550.000 sebelum retur, Rp50.000 retur sah, dan Rp500.000 terpakai. |
| WS-02 | Riwayat Cash dengan anggota | PASS | Checkout POS menyimpan kepemilikan dan satu pembayaran. PWA menampilkan Cash/Tunai yang terverifikasi, menguji dua akun, serta menunjukkan struk dan retur tanpa mengubah nilai transaksi. |
| WS-03 | Rincian Potongan Simpanan | PASS | Rincian payroll, nominal pengaturan, status pengajuan, komponen yang konsisten, dan metadata opsional diuji. |
| WS-04 | Status Penarikan Simpanan | PARTIAL | Penyimpangan status direproduksi dan diperbaiki pada sisi baca. Kasus spesifik 11 September 2025 belum dapat diidentifikasi tanpa referensi dan akses baca yang diotorisasi. |
| WS-05 | Tombol pengajuan tetap terlihat | PASS | Chromium dan WebKit membuktikan posisi tombol, daftar panjang dan kosong, ganti tab, navigasi kembali, serta simulasi perubahan viewport dan safe area. |

[Bukti pengujian](04_TEST_RESULTS.md) · [Pemetaan dan kasus penarikan](02_DATA_MAPPING.md)

## Inventaris perubahan

| Area | Berkas |
|---|---|
| Rute anggota | `app/(member)/{transaksi,saldo,simpanan,potongan}/page.tsx`, `app/(member)/potongan/ajukan/page.tsx`, serta `app/api/transaksi/struk/[saleId]/route.ts` di PWA. |
| Pembaca data | `server/kosipa/store.reader.ts`, `member.reader.ts`, dan layanan `transactions{,.server}.ts`, `savings.ts`, `deductions.ts`, `store-credit.server.ts` di PWA. |
| Interaksi | `TransactionFilters.tsx`, `CashReceiptItems.tsx`, `SavingsViews.tsx`, `DeductionChangeLink.tsx`, `Screen.tsx`, `components.css`, `screens.css` di PWA. |
| View dan fixture | `apps/mobile_kkisi/db/reader/001_member_read_views.sql`, `docs/migration/sql/mobile-member-pwa-production.sql`, `apps/mobile_kkisi/db/fixtures/legacy-schema.sql`, `apps/mobile_kkisi/integration/seed.mjs`, dan `apps/web/tests/fixtures/pos-schema.sql`. |
| Pengujian | PWA `tests/e2e/run.mjs`, `tests/integration/{auth-and-readers,cash-pos-history}.test.mjs`, `tests/unit/{config-and-security,features,member-history-period,withdrawals}.test.mjs` dan Console `tests/pos-checkout-db.test.mjs`. |

[PWA](../../../../apps/mobile_kkisi/) · [Definisi view production](../../../migration/sql/mobile-member-pwa-production.sql) · [Tes checkout POS](../../../../apps/web/tests/pos-checkout-db.test.mjs)

## Kesiapan rilis

Kandidat siap untuk UAT staging yang diotorisasi. Produksi masih menunggu pemasangan view struk tambahan dan verifikasi pembaca dengan data serta akun uji yang disetujui. Versi ini belum dipublikasikan. Perubahan aplikasi bersifat baca untuk riwayat dan detail. Jalur mutasi POS, KOSIPA, saldo simpanan dan pengajuan potongan tetap menggunakan writer yang sudah ada. Tidak ada migrasi tabel bisnis, koreksi historis, atau perubahan status keuangan.

Untuk rilis yang disetujui, ambil hanya definisi `db_salesitems` dari manifest dan pasang di skema view anggota dengan pemilik yang berwenang. Verifikasi kolom dan izin pembaca, rencana eksekusi query dengan ukuran data representatif, serta hasil menggunakan akun A/B. Verifikasi sumber WIB untuk writer pesanan daring dan lakukan smoke test PWA terpasang pada perangkat fisik Android/iOS. Periksa ulang kasus penarikan produktif hanya dengan referensi yang sah. Gunakan image PWA sebelumnya sebagai rollback aplikasi. View bersifat aditif dan dapat ditinggalkan untuk rollback cepat, atau dihapus sendiri setelah runtime lama aktif. Skrip rollback bootstrap penuh mencakup objek lain dan berada di luar rollback perubahan ini.

[Panduan deployment PWA](../../implementation/08_DEPLOYMENT_GUIDE.md)
