# Hasil pengujian

Validasi lokal memakai MariaDB sintetis dengan skema view dan sesi anggota terpisah. Playwright membuka hasil production build PWA pada loopback. Tangkapan layar berisi data uji. Ukuran layar dan safe area diuji di browser. Perangkat fisik dan deployment staging/produksi berada di luar bukti ini.

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `pnpm typecheck` | Empat paket lulus. |
| `pnpm lint` | 0 error, 7 peringatan yang juga ada saat baseline. |
| `pnpm -r --workspace-concurrency=1 test` | 1.283 lulus, 238 tes opt-in dilewati, 4 TODO, 0 gagal. PWA 54 lulus. |
| `pnpm mobile:build` dan `pnpm build` | Kedua production build lulus. |
| `pnpm --filter @koperasi/mobile-kkisi stack:up`, lalu `pnpm mobile:test:integration` | 22 lulus pada MariaDB 11.4 lokal dengan akun pembaca terbatas. |
| `pnpm test:pos-db` dengan fixture POS bertanda sintetis pada port 3310 | 13 lulus pada MariaDB 10.11 lokal, termasuk real checkout Cash dengan anggota dan 20 pengajuan Credit lintas cabang. |
| `E2E_SCREENSHOTS=0 E2E_WEBKIT=1 E2E_FINANCIAL_SCREENSHOTS=/tmp/kkisi-financial-shots pnpm mobile:test:e2e` | 36 langkah lulus di Chromium dengan langkah tambahan WebKit. |
| `node --check apps/mobile_kkisi/tests/e2e/run.mjs` dan `git diff --check` | Lulus. |

Runner POS awal mengungkap dua masalah fixture. Schema checkout terpisah belum mempunyai tabel retur yang sekarang dibaca POS. Harness juga berbagi satu pool untuk semua transaksi tulis dan pembacaan retur, sehingga uji konkurensi gagal. Fixture kini memuat struktur tabel retur dan harness punya pool terpisah seperti aplikasi. Perubahan berada di fixture dan tes. Tes browser yang ditambahkan gagal pada baseline karena baris historis payroll dan pengaturan potongan belum dapat dibuka. Regresi MariaDB gagal sebelum perbaikan karena retur Rp86.000 dihitung untuk kasus yang seharusnya hanya Rp50.000.

Dua percobaan `pnpm test` sesudah implementasi menghasilkan kegagalan yang berbeda pada tes Console yang sudah ada. Tes batas waktu bcrypt mengukur jeda event loop 65 ms saat pemeriksaan berjalan bersamaan. Tes QR memakai token acak dan suffix tetap untuk kasus token yang diubah. Kedua tes lulus dalam verifikasi workspace berurutan. Implementasi verifier dan QR berada di luar perubahan ini.

## Reproduksi di browser lokal

1. Jalankan stack sintetis dan build PWA, lalu jalankan skrip browser dari tabel di atas. Opsi `E2E_WEBKIT=1` memakai Chromium dan WebKit yang terpasang melalui Playwright.
2. Di Transaksi, ubah Bulan transaksi ke bulan sebelumnya dan bulan berjalan. Periksa nomor transaksi kasir dan daring di kedua sisi batas bulan serta validasi tautan periode lama.
3. Buka struk tunai `SL-UJI-CASH-A`. Periksa cabang, barang, total dan retur. Skrip masuk sebagai akun B dan memeriksa bahwa struk akun A tidak dapat dibaca.
4. Buka salah satu catatan historis di Potongan dan tab Potongan dalam Simpanan. Periksa rincian, tutup dengan Escape, gulir ke baris terakhir dan buka formulir dari tombol bawah.
5. Buka Simpanan > Penarikan dan pilih referensi sintetis `PNR-UJI-1`. Rincian menunjukkan persetujuan di buku simpanan serta petunjuk konfirmasi pencairan.

## Matriks penerimaan

| Skenario | Bukti |
|---|---|
| Pilih bulan dan muat ulang, bookmark label lama, bulan invalid | UI, unit dan pembaca MariaDB menguji bulan kanonis, tautan lama, dan filter invalid yang menampilkan keadaan kosong dengan reset. |
| Batas bulan | Online 23:59:59 pada akhir bulan dan 00:00:00 pada awal bulan berikutnya masuk periode masing-masing. Kasir memakai DATE. Unit juga mencakup pergantian WIB dan Desember. |
| Cash terhubung, umum, NIK ambigu dan kunci konflik | Checkout menyimpan pilihan anggota. Riwayat dan API milik A/B diuji di browser, dan fixture MariaDB menguji konflik, draft, ID saja serta penjualan bukan POS. |
| Credit dan retur | Satu checkout Cash menjaga limit Credit. Retur aktif ditampilkan terpisah pada struk. Retur Cancel, nonaktif, dan cabang salah tidak ditambahkan ke retur Cash. Saldo mengikuti aturan retur Kredit POS. |
| Rincian Potongan | Lembar payroll historis menampilkan Rp1.900.000 dan komponen yang sesuai. Riwayat pengaturan serta pengajuan menampilkan sumber masing-masing. Unit menguji selisih sub-sen, format periode dan metadata kosong. |
| Penarikan | Browser menguji menunggu keputusan, diproses, disetujui, ditolak dan perlu konfirmasi. Uji MariaDB mencakup dokumen ganda, pemilik beda, jenis beda, nominal beda dan urutan tanggal. Tanggal cair tidak dipakai sebagai bukti pembayaran. |
| Kasus nyata penarikan 11 Sep 2025 | PARTIAL. Penyebab yang mungkin didukung kode dan reproduksi sintetis. Identitas pengajuan dan hasil operasional masih perlu diperiksa. |
| Tombol Potongan | Lulus pada 12 baris, daftar singkat, payroll kosong, tab switch, dan alur form pulang-pergi. Chromium menguji 320/360/390/430 px dan keyboard navigasi. WebKit menguji 320/390/430 px, lanskap 844×390 dan simulasi safe area 34 px. Form diuji pada viewport yang dipendekkan untuk mensimulasikan keyboard. |
| Regresi checkout, saldo dan pelaporan | Suite checkout POS, reader simpanan serta workspace tests lulus. Suite opt-in tambahan tidak dihitung sebagai hasil lulus. |

## Tangkapan layar

- [Filter bulan Transaksi](screenshots/transaksi-periode.png) dan [saldo Kredit Toko](screenshots/saldo-kredit-bulanan.png)
- [Struk Tunai dan nilai retur](screenshots/transaksi-struk-tunai.png)
- [Rincian periode Potongan payroll](screenshots/potongan-payroll-detail.png)
- [Tombol saat daftar panjang](screenshots/potongan-payroll-long-history.png) dan [tab Simpanan > Potongan](screenshots/simpanan-potongan-action.png)
- [Rincian penarikan](screenshots/penarikan-status.png) dan [lembar Potongan di WebKit](screenshots/webkit-potongan-detail.png)

## Pemeriksaan desain

- **Interaksi PASS.** Native dialog dibuka dengan Enter, Escape mengembalikan fokus, tautan pengajuan menyelesaikan navigasi, dan struk yang gagal dimuat dapat dicoba kembali.
- **Layout PASS.** Tidak ada overflow horizontal pada ukuran uji. Tombol tetap di atas tab navigasi dan baris terakhir dapat terlihat penuh. Lembar detail tampil di lapisan modal browser.
- **Warna PASS pada pasangan yang diukur.** Putih/brand biru 10,04:1, teks sekunder/putih 6,36:1, dan warna teks status pada latarnya 6,65:1 sampai 7,29:1. Chevron menandai baris yang dapat dibuka. Identitas visual dan hierarki mengikuti layar anggota.
