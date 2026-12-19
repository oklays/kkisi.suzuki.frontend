# Audit Simpanan Wajib & Pokok 2026 dan Rencana Patch Produksi

Snapshot DB: 5 Des 2026, 18:30 WIB. Database `n1608204_smart_kopkar`, dibaca **read-only** (`SET SESSION TRANSACTION READ ONLY` dan transaksi di-ROLLBACK; tidak ada perubahan).
Acuan yang dianggap benar: `docs/SIMPANAN POKOK & WAJIB 2026_ FIX (Autosaved).xlsx`.

Data per anggota tidak disimpan di folder ini karena folder ini ikut ter-commit. Semuanya ada di `.local/simpanan-wajib-2026/` (gitignored):

| File | Isi |
|---|---|
| `AUDIT_SIMPANAN_WAJIB_POKOK_2026-12-05.xlsx` | Ringkasan, hasil per anggota (SESUAI / TIDAK SESUAI), dan satu sheet untuk setiap fase patch A–F |
| `patch_actions.json` | Input mesin untuk pembuatan SQL |
| `tools/` | Skrip ekstrak read-only (`s2.php`) dan skrip pembanding (`compare.py`, `build_report.py`) untuk audit ulang dan verifikasi |
| `snapshot/prod_extract_2026-12-05.jsonl` | Data mentah snapshot |

---

## 1. Hasil audit

### 1.1 Cara membandingkan

- Pencocokan memakai NIK numerik (`03039` di DB = `3039` di Excel).
- Saldo DB dihitung sama seperti KOSIPA: **SALDO AWAL terakhir + semua mutasi `APPROVED` sejak tahun SALDO AWAL itu** (kredit + kredit_cash − debit).
  - Dokumen SALDO AWAL Wajib 2024 adalah *restatement*: nilainya sama dengan SALDO AWAL 2023 ditambah mutasi 2023, dan ini sudah diverifikasi pada 1.304 anggota.
  - Karena itu menjumlah semua dokumen akan menghitung 2023 dua kali.
- Yang dibandingkan:
  - saldo akhir 2025;
  - setoran per bulan Jan–Okt 2026;
  - saldo per Okt 2026;
  - simpanan pokok;
  - setting potongan bulanan.
- November 2026 sudah ada di matrix payroll (`POT20261100162/163`, APPROVED) tetapi belum diposting ke buku simpanan. Desember masih rencana. Keduanya hanya diperiksa terpisah.
- Satu koreksi pada Excel: baris NIK **30668** (MUHAMAD ABI NUR ILMI) seharusnya **32668**. Nama, potongan, dan matrix November cocok ke 32668, sedangkan 30668 di DB adalah anggota lain.
- NIK 4829 muncul di kedua sheet; yang dipakai adalah baris PENSIUN RESIGN.

### 1.2 Ringkasan

| Kelompok | Sesuai | Sesuai, tapi setting potongan perlu dibenahi | Tidak sesuai |
|---|---:|---:|---:|
| Sheet POKOK WAJIB 2026 (1.107 anggota) | **814** | 18 | **275** |
| Sheet PENSIUN RESIGN 2026 (31 anggota) | 0 | 0 | **31** |

| Temuan | Anggota | Akar masalah |
|---|---:|---|
| Simpanan pokok beda (Excel Rp 500.000, DB Rp 0) | 196 | Anggota yang masuk sejak pertengahan 2024 tidak pernah diposting pokoknya (dokumen pokok terakhir Jun 2024). |
| Saldo akhir 2025 beda | 86 | 69 anggota (mayoritas BMP) **tidak ikut posting payroll Wajib Nov 2024** (selisih tepat sebesar potongan 1 bulan). Selebihnya kasus individual: saldo lama anggota yang keluar lalu masuk lagi masih terbawa, 2 anggota baru dengan saldo 2025 belum tercatat, dan beberapa selisih Rp 50 rb sampai Rp 40 jt. |
| Setoran Jan–Okt 2026 beda | 11 | Payroll Agu–Sep tidak tercatat (1 anggota). Juni tertukar Rp 100 rb ↔ Rp 2,5 jt (2 anggota). Jan, Jul, Okt beda Rp 100 rb (8 anggota). |
| Setting potongan bulanan beda | 50 (+26 di sheet keluar) | Potongan pensiunan/resign masih `status=1`, 18 anggota baru tidak punya baris di `m_simpanan_aktif`, 1 nominal belum naik, dan 1 baris ganda. |
| Anggota keluar 2026, pencairan belum dicatat | 31 | Sejak Sep 2023 hampir tidak ada dokumen DEBIT (pencairan). Saldo DB 27 dari 31 anggota sama dengan Excel; hanya pencairannya yang belum diposting. |
| Data anggota ganda (`8775`/`08775`, `8945`/`08945`) | 2 | Dua baris `m_anggota` untuk orang yang sama. |

### 1.3 Temuan di luar isi Excel

1. **545 NIK di DB tidak ada di Excel tetapi masih bersaldo.** Rinciannya:
   - 480 di antaranya punya saldo Wajib **Rp 7.369.810.000**.
   - Mayoritas berstatus PENSIUN/RESIGN, dengan payroll terakhir di 2023–2025.
   - Pencairan mereka tidak pernah dicatat sebagai DEBIT.
   - 31 dari mereka masih berstatus AKTIVE di `m_anggota`, dan 2 masih punya potongan aktif tanpa riwayat payroll.
2. **Saldo Wajib di console dan PWA anggota (app.kkisitb2.id) terlalu besar.**
   - Keduanya menjumlah semua mutasi, termasuk dua SALDO AWAL (`summarizeTypes` di `packages/domain/src/kosipa/savings-read.ts` dan `typeSummary` di `apps/mobile_kkisi/src/server/kosipa/member.reader.ts`).
   - Akibatnya 911 anggota aktif terlihat punya saldo lebih besar, totalnya **Rp 10,37 miliar**. Contoh NIK 3039: tampil Rp 55,6 jt, seharusnya Rp 31,4 jt.
3. **KOSIPA hanya menampilkan setoran tahun berjalan sebagai saldo.**
   - Kartu simpanan, outstanding, dan Hak & Kewajiban menghitung Wajib = SALDO AWAL tahun berjalan + mutasi tahun berjalan.
   - Tidak ada SALDO AWAL 2025 maupun 2026, sehingga saldo awal 2026 tidak muncul.
   - Hak & Kewajiban juga **menambahkan** debit (`SUM(kredit+kredit_cash+debit)`). Ini bug di kode legacy.
4. **Nov 2026 di matrix payroll:**
   - Suzuki: Rp 129.450.000, sama persis dengan Excel.
   - BMP: Rp 17,6 jt, sedangkan Excel Rp 17,7 jt (NIK 91413 = 0 di matrix).
   - Matrix KOPERASI (`POT20261100164`) masih OPEN.
   - Tabel `rek_simpanan.saldo_sim_wajib` tidak dipakai (semua 0) dan tidak perlu disentuh.

---

## 2. Pendekatan patch

**Prinsip:**
- Riwayat lama tidak diubah atau dihapus.
- Semua koreksi masuk sebagai **dokumen baru** di `trans_simpanan` + `trans_simpanan_dtl`.
  - Formatnya meniru dokumen legacy (`KAS…`/`DBT…`, `doc_status='APPROVED'`, `akun_jenis_simpanan` sesuai `m_jenis_simpanan`).
  - Setiap dokumen ditandai `remarks` yang diawali `REKON-2026`, sehingga mudah diaudit dan bisa di-rollback dengan menghapus dokumen bertanda itu.
- Tidak ada DDL dan tidak ada tabel baru di `smart_kopkar`.

**Inti patch: SALDO AWAL 2026.**
- Satu dokumen `SALDO AWAL` Wajib, periode 2026-01, dengan nilai per anggota = kolom *Saldo Akhir Simp. Wajib 2025* di Excel.
- Ini cara yang sama dengan yang dipakai koperasi pada 2023 dan 2024, dan inilah yang dibaca semua layar KOSIPA (yang dihitung per tahun).
- Satu dokumen ini menyelesaikan 86 selisih saldo 2025 sekaligus, termasuk 69 anggota yang terlewat payroll Nov 2024, tanpa mengubah riwayat.

**Syarat wajib:** console dan PWA harus memakai rumus "SALDO AWAL terakhir + mutasi sejak itu" **sebelum** dokumen ini diposting (Fase 0). Kalau tidak, saldo yang mereka tampilkan akan bertambah lagi sebesar Rp 13,95 miliar.

## 3. Fase patch

Jumlah di bawah berasal dari snapshot. Skrip SQL dibuat ulang dari snapshot baru tepat sebelum eksekusi.

| Fase | Aksi | Baris | Nilai |
|---|---|---:|---:|
| **0** | Perbaikan kode console + PWA: saldo = SALDO AWAL terakhir + mutasi sejak tahun itu. Rilis dan verifikasi lebih dulu. | – | – |
| **A** | 1 dokumen KREDIT `SALDO AWAL` Wajib periode 2026-01 (`doc_date` 2026-01-01). Isinya 1 baris per anggota Excel yang saldo 2025-nya > 0 (sheet aktif + keluar). | 1.078 | Rp 13.951.413.939 |
| **B** | Koreksi setoran 2026 per bulan, dengan periode = bulan yang dikoreksi. Kekurangan diposting sebagai KREDIT `PAYROLL` (`remarks` REKON-2026), kelebihan sebagai DEBIT `CASH/TRANSFER`. | 12 | +Rp 4.300.000 / −Rp 2.900.000 |
| **C** | Koreksi pokok: 1 dokumen KREDIT `SALDO AWAL` Pokok periode 2026-01 berisi selisih Excel − DB. Pokok tidak dihitung per tahun di KOSIPA. | 196 | Rp 98.475.000 |
| **D** | Setting potongan (`m_simpanan_aktif` + `m_anggota.sim_wajib`/`status_pot_wajib`) diselaraskan ke nominal bulan terakhir di Excel: 56 dinonaktifkan, 18 baris baru ditambahkan, 1 nominal diubah, 1 baris ganda dinonaktifkan. Harus selesai **sebelum matrix Desember dibuat**. | 76 | – |
| **E** | Pencairan anggota keluar 2026: DEBIT `CASH/TRANSFER` Wajib (= Total Saldo 2026 di Excel) dan Pokok, satu dokumen per bulan keluar, `tgl_cair` = kolom HK TF. 13 anggota belum punya tanggal transfer di Excel dan perlu dikonfirmasi dulu. | 31 | Wajib Rp 553.659.500, Pokok Rp 7.690.000 |
| **F** | Eks-anggota 2023–2025 yang tidak ada di Excel: DEBIT pencairan sebesar saldo DB. **Hanya** dijalankan untuk NIK yang pencairannya terbukti dari laporan pensiun/resign 2024 & 2025. | ≤ 545 | ≤ Rp 7.369.810.000 |
| **G** | Nov 2026 tidak di-patch: diposting lewat proses KOSIPA biasa (`sim_payroll`) dari matrix yang sudah APPROVED, lalu diverifikasi terhadap Excel. NIK 91413 dan matrix KOPERASI dibenahi dulu. Untuk Desember: matrix dibuat setelah Fase D, lalu dicocokkan ke kolom Desember sebelum di-approve. | – | – |
| **H** | Kebersihan data: 2 baris `m_anggota` ganda, 31 anggota yang masih AKTIVE di DB tetapi tidak ada di Excel, status NIK 6785, dan koreksi NIK 30668 → 32668 di Excel. Dikerjakan lewat layar KOSIPA atau keputusan owner, bukan lewat patch massal. | – | – |

Setelah Fase 0, A, B, C, E: saldo Wajib per Okt 2026 untuk setiap anggota aktif = saldo 2025 Excel + Jan–Okt Excel. Setelah November dan Desember diposting: = *Total Saldo Simpanan Wajib 2026* Excel. Anggota keluar = 0.

## 4. Prosedur eksekusi (manual, oleh owner)

Sesuai kebijakan, perubahan DB produksi hanya lewat SQL yang sudah direview dan dijalankan owner.

1. **Bekukan input.** Tidak ada posting simpanan atau penarikan di KOSIPA selama jendela eksekusi.
2. **Backup.** `mysqldump` tabel `trans_simpanan`, `trans_simpanan_dtl`, `m_simpanan_aktif`, `m_anggota` lewat cPanel, simpan di luar `public_html`.
3. **Ekstrak ulang dan generate.** Jalankan `tools/s2.php` (read-only), lalu `compare.py` dan `build_report.py`. Hanya selisih terhadap snapshot ini yang perlu direview ulang.
4. **Preflight** (`01_preflight.sql`, read-only). Memastikan:
   - `MAX(id)` header/dtl dan jumlah dokumen per jenis sama dengan saat generate;
   - belum ada dokumen `remarks LIKE 'REKON-2026%'`;
   - saldo per anggota sama dengan nilai yang dipakai saat generate.
5. **Patch** (`02_patch.sql`). Satu blok `START TRANSACTION … COMMIT` per fase:
   - header diinsert, lalu `doc_no` = prefix + YYYYMM + `LPAD(id,5,'0')`;
   - baris detail di-insert dengan `nik_kar` sesuai format di `m_anggota`;
   - hitungan baris dan total dicek sebelum COMMIT; kalau beda, ROLLBACK.
6. **Verifikasi** (`03_verify.sql` + audit ulang): target **0 TIDAK SESUAI** untuk sheet aktif, dan saldo 0 untuk sheet keluar.
7. **Rollback** (`99_rollback.sql`):
   - `DELETE` detail + header dengan `remarks LIKE 'REKON-2026%'`;
   - `UPDATE m_simpanan_aktif`/`m_anggota` kembali ke nilai sebelum patch, yang dicetak di file itu saat generate.

**Hak akses:** akun eksekusi cukup punya INSERT/DELETE pada `trans_simpanan` dan `trans_simpanan_dtl`, INSERT/UPDATE pada `m_simpanan_aktif`, dan UPDATE pada kolom `m_anggota.sim_wajib`/`status_pot_wajib`. Jangan memakai akun aplikasi.

## 5. Keputusan yang dibutuhkan dari owner

1. **Pendekatan SALDO AWAL 2026** (Fase A) dan rilis perbaikan saldo console/PWA (Fase 0) lebih dulu.
2. **Fase F**: apakah ada laporan pensiun/resign 2024 & 2025 sebagai bukti pencairan untuk 480 eks-anggota (Rp 7,37 M)? Tanpa bukti, saldo mereka dibiarkan dan cukup dilaporkan.
3. **13 anggota keluar tanpa tanggal transfer**: sudah dicairkan? Kalau sudah, kapan?
4. **Pokok 196 anggota**: apakah Rp 500.000 sudah benar-benar dibayar (lunas)? Atau ada yang masih dicicil, sehingga pokok perlu dicatat bertahap?
5. **Tutup buku tahunan**: setiap Januari perlu SALDO AWAL tahun baru (2027 dst.). Kalau tidak, KOSIPA kembali hanya menampilkan setoran tahun berjalan. Usul: skrip yang sama dijalankan sebagai prosedur tutup buku.
