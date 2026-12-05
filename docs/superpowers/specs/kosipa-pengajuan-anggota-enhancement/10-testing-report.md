# Laporan pengujian Pengajuan Anggota

Bukti tanggal 5 Desember 2026, branch `feat/kosipa-pengajuan-anggota`, working tree belum di-commit. Semua uji DB dan browser berjalan di stack sintetis terisolasi `kkisi-kosipa-fa01` (MariaDB 127.0.0.1:3322, console :3230 dari build produksi `.next-kfa01`). Tidak ada tes yang menyentuh `kkisi_staging`, DEV LOCAL, atau produksi.

## Ringkasan hasil

| Lapisan | Perintah | Hasil |
|---|---|---|
| Typecheck monorepo | `pnpm typecheck` | Lulus, 0 error |
| Lint monorepo | `pnpm lint` | 0 error, 8 warning lama di luar modul ini |
| Unit `packages/domain` | `pnpm test` | 432 lulus, 0 gagal |
| Unit `packages/application` | `pnpm test` | 250 lulus, 0 gagal, 4 TODO lama milik repository anggota |
| Unit `apps/mobile_kkisi` | `pnpm test` | 57 lulus, 0 gagal |
| Unit `apps/web` | `node --test tests/*.test.mjs` | 597 lulus, 254 dilewati (butuh stack opt-in), 1 gagal flaky (lihat di bawah) |
| DB Pengajuan Anggota | `KOSIPA_FA01=1 node --test --test-concurrency=1 tests/kosipa-member-request-db.test.mjs tests/kosipa-legacy-fence-db.test.mjs` | 19 lulus, 0 gagal, 0 dilewati |
| Browser Pengajuan Anggota | `node tests/kosipa-member-request-browser.mjs` | 6 langkah lulus, tanpa error konsol |
| Build produksi | `integration/kosipa-full-access/app-server.mjs build` | Lulus. Satu warning lama: `process.exit` di `src/instrumentation.ts` |

Tes yang gagal flaky adalah `P2 dynamic member QR` di `tests/pos-qr.test.mjs`. Tes ini lulus tiga kali berturut-turut saat dijalankan sendiri. File tidak berubah sejak commit `f79fa562` (10 Nov 2026) dan tidak terkait modul ini.

## Cakupan skenario

| ID | Skenario | Bukti | Status |
|---|---|---|---|
| FT-01 | Memuat pengajuan pinjaman | Browser langkah 3 dan 6 | Lulus |
| FT-02 | Memuat pengajuan simpanan | Browser langkah 6, DB `paged savings request read…` | Lulus |
| FT-03 | Filter status | Browser langkah 6 (kartu Menunggu → `status=OPEN`), DB filter POSTING | Lulus |
| FT-04 | Filter bulan | DB: baris tanggal 1 bulan berikutnya tidak ikut terhitung | Lulus |
| FT-05 | Filter jenis | Browser langkah 6 | Lulus |
| FT-06 | Filter kanal | Browser langkah 6, DB kanal `public-link` | Lulus |
| FT-07 | Cari nomor pengajuan | Browser langkah 6 (hasil kosong) dan DB prefix search | Lulus |
| FT-08 | Detail | Browser langkah 3 (drawer, fokus kembali ke tombol setelah Escape) | Lulus |
| FT-09 | Setujui pinjaman | Persetujuan request pinjaman belum tersedia di native (konversi). Lihat [matriks](02-feature-parity-matrix.md) | Belum diimplementasikan |
| FT-10 | Tolak pinjaman | Browser langkah 4, DB `reject loan request…` (stale version ditolak) | Lulus |
| FT-11/12 | Konversi dan jadwal angsuran | Butuh rekonsiliasi finansial. Jalur Anuitas legacy rusak (lihat register anomali) | Belum diimplementasikan |
| FT-13 | Setujui simpanan | Browser langkah 5, DB `approve deduction…` | Lulus |
| FT-14 | Tolak simpanan | DB `…reject changes only the header` | Lulus |
| FT-15 | Periode efektif | DB `deduction intake… effective next month`. Periode master saat approval masih SAV-03 | Sebagian |
| FT-16 | Buat manual | Tidak ada workflow manual yang terverifikasi pada request | Tidak berlaku (lihat matriks) |
| FT-17 | Paginasi dan total | Browser langkah 6, DB 27 baris dalam 3 halaman tanpa duplikasi | Lulus |
| FT-18 | Cegah persetujuan ganda | DB `concurrent savings approvals… commit once` | Lulus |
| FT-19 | Cegah aksi tanpa izin | Browser langkah 2–3 (POST reject tanpa izin ditolak, tanpa grant hanya baca) | Lulus |
| FT-20 | Akses lintas cabang | Browser langkah 2 (peran terikat cabang mendapat 403 untuk daftar dan detail) | Lulus |
| FT-21 | Rollback transaksi | DB postcondition dan fence menolak sebelum menulis | Lulus |
| FT-22 | Sinkronisasi PWA | Belum diuji end-to-end dengan PWA hidup | Perlu verifikasi |
| FT-23 | Kompatibilitas legacy | DB fence: kedua controller simpanan legacy dan delapan controller status pinjaman | Lulus |
| FT-24 | Riwayat audit | DB ledger tanpa NIK | Lulus |
| FT-25 | Kosong dan error | Browser langkah 6 (state kosong) | Lulus (state error hanya ditinjau dari kode) |
| FT-26 | Approve dan reject bersamaan | DB stale version dan konkurensi approve | Lulus |
| FT-27 | Legacy dan native bersamaan | DB fence per transaksi | Lulus untuk fence. Drain request legacy yang sudah berjalan masih langkah operator |

## Tampilan

Suite browser memotret dan memeriksa overflow horizontal pada 1920×1080, 1650×930, 1440×900, 1366×768, 1280×800, 768×1024, dan 375×812 untuk kedua tab. Tidak ada overflow halaman.

## Perbaikan pada iterasi ini

| Temuan | Akar masalah | Perbaikan |
|---|---|---|
| Kolom Kanal, Status, dan Aksi rata kanan, kolom nominal tidak | `FinancialTable` memberi kelas `num` per indeks anak `<tr>`. Fragment kolom khusus tab dihitung sebagai satu anak, sehingga indeks bergeser | Sel khusus tab memakai array ber-key, yang diratakan oleh `Children.map` |
| Teks ringkasan pada panel keputusan terpotong di tepi drawer | `<dialog>` berada di dalam sel aksi `white-space: nowrap` dan mewarisinya | `.requests-drawer` mengatur ulang `white-space` dan `text-align` |
| Nama aksesibel filter berisi opsi terpilih ("Status Menunggu") | `<label>` membungkus `<select>` | Label memakai `htmlFor`/`id` eksplisit |
| Guard `lock-wait.test.mjs` gagal | Transaksi snapshot daftar yang baru tidak diawali `capLockWait` | Transaksi diawali `capLockWait(tx)` |
| Tes paralel intake gagal pada suite penuh | Tes detail duplikat meninggalkan 2 request OPEN SREQ0001, sehingga batas 3 OPEN tercapai | Tes membersihkan barisnya di `finally` |
| Fixture browser ditolak MariaDB | `is_payroll` dan `status_notif` NOT NULL tanpa default | Fixture mengisi kedua kolom |
