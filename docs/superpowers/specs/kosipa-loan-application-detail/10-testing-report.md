# Verifikasi

## Lingkungan

Build Next.js dengan profil lokal sintetis FA-01 di port 3247. Browser Chromium memakai akun fixture dan database terisolasi di port 3322. Kueri perbandingan indeks memakai MariaDB staging lokal di port 3307. Penolakan pengajuan uji terjadi di database sintetis.

## Hasil

| Pemeriksaan | Hasil terakhir |
|---|---|
| `pnpm check` | Lint dan typecheck lulus. Uji lulus 436 domain, 250 aplikasi, 57 Mobile PWA, dan 598 web. Suite default melewati 255 uji web yang bergantung pada environment. |
| Build produksi web | Lulus dengan rute detail dan simulasi dinamis. |
| Integrasi MariaDB FA-01 | 16 lulus, 0 gagal, 0 dilewati. |
| Chromium build produksi lokal | 7 skenario lulus, termasuk ketujuh ukuran viewport, pembaca Member PWA dan fixture detail APPROVED. |

Satu percobaan `pnpm check` sebelumnya gagal pada uji POS QR yang mengubah dua karakter akhir token menjadi `AA`. Uji itu menerima `QR_ALREADY_USED` pada percobaan tersebut dan mengharapkan `INVALID_QR`. Uji yang sama lulus pada run terakhir. [Log check](../../../../.local/loan-application-detail/check-final.log), [build](../../../../.local/loan-application-detail/build.log), [MariaDB](../../../../.local/loan-application-detail/db-tests.log), [browser](../../../../.local/loan-application-detail/browser-final.log).

## Cakupan

| Area | Bukti |
|---|---|
| Akses | Peran cabang ditolak pada halaman detail dan API. Akun lintas cabang tanpa grant keputusan hanya dapat membaca. |
| Navigasi | Link mata, akses langsung, refresh, tab lain, back/forward, ID invalid, dan Kembali dengan filter. |
| Simulasi | Hasil awal dari server tanpa request simulasi tambahan, nominal/tenor manual, draft kedaluwarsa, nominal di luar batas, reset, dan header asal tetap sama. |
| Finansial | Fixture Flat 1%, Anuitas 0%, biaya terpisah, saldo jadwal nol, dan acuan gaji 70%. Kewajiban aktif dengan sisa pokok nol dan satu cicilan tetap muncul. |
| Penolakan | Alasan wajib, hasil serta stamp tersimpan, UI memperbarui halaman, pembaca Member PWA menampilkan status dan alasan dari data sintetis. |
| DB | Perubahan versi dari legacy, penolakan terhadap dokumen yang sudah dikonversi, fence untuk editor produk, transaksi dengan rollback header dan ledger, dan dua retry konkuren berakhir dengan satu ledger. |
| Simpanan | Drawer dan persetujuan tetap berfungsi. Uji juga mencakup filter, ringkasan dan pagination. |

Benchmark database tersedia di [11-performance-benchmark.md](11-performance-benchmark.md). Uji approval atau konversi native, adu konfirmasi dan penolakan, adu writer native dan legacy, pencairan, serta penerapan payroll pascakonversi belum dijalankan karena alur konversi belum tersedia. Riwayat hasil persetujuan menggunakan fixture yang sudah `APPROVED`.

## Bukti Chromium

- Tampilan sebelumnya mencakup [daftar](../../../../.local/loan-application-detail/screenshots/before-list.png), [drawer](../../../../.local/loan-application-detail/screenshots/before-drawer.png).
- Halaman detail pada [1920×1080](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-1920.png), [1650×930](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-desktop.png), [1440×900](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-1440.png), [1366×768](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-1366.png), [1280×800](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-1280.png), [tablet 768×1024](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-768.png), [ponsel 375×812](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-375.png).
- Bukti interaksi meliputi [hasil hitung, parameter dan rincian biaya](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-simulation.png), [dialog penolakan](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-reject-modal.png), [detail ditolak](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-rejected.png), [fixture disetujui](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-approved-fixture.png).

## Reproduksi

```sh
pnpm check
KOSIPA_FA01=1 pnpm --filter @koperasi/web exec node --experimental-strip-types --test tests/kosipa-member-request-db.test.mjs
KFA_BROWSER_PORT=3247 KFA_SCREENSHOTS="$PWD/.local/loan-application-detail/screenshots" pnpm --filter @koperasi/web exec node --experimental-strip-types tests/kosipa-member-request-browser.mjs
```

Jalankan uji DB terisolasi secara bergantian dengan uji browser. Uji browser memerlukan runtime build terbaru dengan `APP_ORIGIN` yang cocok, akun sintetis, guard FA-01, dan penyiapan request writer. [Browser suite](../../../../apps/web/tests/kosipa-member-request-browser.mjs), [DB suite](../../../../apps/web/tests/kosipa-member-request-db.test.mjs), [fixture runner](../../../../integration/kosipa-full-access/local-stack.mjs).

## Tambahan verifikasi Proses Pengajuan

- Chromium lulus delapan skenario. Tombol tetap nonaktif saat menu legacy ditutup atau izin Posting hilang. Saat aktif, dialog membuka tab baru dengan ID menu dan nomor dokumen yang tepat. Pengajuan uji tetap OPEN dan tidak menghasilkan dokumen dari langkah navigasi. Tombol tidak tersedia pada riwayat APPROVED. [Log browser](../../../../.local/loan-application-detail/browser-process.log), [dialog](../../../../.local/loan-application-detail/screenshots/member-request-loan-detail-process-modal.png).
- Runtime CodeIgniter 2.1.4 pada DB sintetis merender tombol Konfirmasi yang sebenarnya setelah login dan GET detail. Uji ini berhenti sebelum POST konfirmasi. [Log runtime](../../../../.local/loan-application-detail/process-legacy-runtime.log).
- Uji pembentukan URL dan navigasi console lulus 19/19. Lint, typecheck, dan build produksi lulus pada perubahan tombol ini.
