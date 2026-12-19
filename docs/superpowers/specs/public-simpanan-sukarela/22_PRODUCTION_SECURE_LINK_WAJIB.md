# 22 — Secure link Simpanan Wajib ke production (rencana & estimasi)

**Tanggal:** 1 Desember 2026 · **Branch:** `feat/pss-secure-link-production-20261201` · **Status:** rencana disetujui owner, implementasi berjalan
**Tujuan:** admin/supervisor KOSIPA membuat link aman per anggota. Anggota membuka link **tanpa login**, melihat potongan Simpanan Wajib saat ini, lalu memverifikasi OTP untuk mengajukan kenaikan. Persetujuan tetap di KOSIPA.

**Pembaruan 17 Desember 2026.** OTP untuk link pribadi Simpanan Wajib hanya melalui WhatsApp. Lihat [alur broadcast dan konfigurasi OTP](23_LINK_SIMPANAN_WAJIB_CONSOLE.md#otp-whatsapp-untuk-link-pribadi--17-desember-2026). Rencana awal dan hasil tes 1 Desember di bawah merupakan catatan historis.

## 1. Keputusan owner (1 Des 2026)

| # | Keputusan |
|---|---|
| K-01 | Link dan OTP dikirim lewat **WhatsApp Cloud API (akun Meta Business milik koperasi)**. **Email SMTP** tetap tersedia untuk link dan konfirmasi, tanpa pengalihan OTP. |
| K-02 | Database production: cari cara lain agar fitur jalan tanpa mengubah tabel legacy. → lihat §2. |
| K-03 | Persetujuan pengajuan tetap di KOSIPA (layar pengajuan mobile yang sudah ada). |

## 2. Arsitektur production (berbeda dari desain CP2)

Desain CP2 (dok. 20) menaruh tabel `pss_*` dan trigger **di dalam** `smart_kopkar`, lalu butuh *hook* di PHP KOSIPA untuk memproses pengajuan. Itu tidak bisa di production: owner tidak mengizinkan DDL di database legacy, hosting menolak GRANT per kolom, dan hook PHP belum ada. Rancangan production:

| Bagian | Production | Alasan |
|---|---|---|
| Data fitur (link, OTP, bukti verifikasi, pengajuan, audit, log pengiriman) | **Database terpisah `n1608204_kkisi_pss`** dengan akun sendiri `n1608204_nxpss` (SELECT, INSERT, UPDATE hanya di DB itu) | Tidak ada DDL/trigger di `smart_kopkar`; pola sama dengan console store dan ledger yang sudah live |
| Baca data anggota & potongan | Reader yang sudah ada (`nxread`, SELECT saja) | Tidak ada akun baru di DB legacy |
| Tulis pengajuan ke legacy | **Intake anggota yang sudah live** (`nxkreq`, SELECT+INSERT): satu baris `PPS-MBL-…` status `OPEN` di `trans_simpanan_pengajuan`, plus baris ledger | Terverifikasi dari source CI2: layar `pengajuan_mobile_c` menampilkan semua baris tanpa filter `is_mobile`/`remarks`, dan persetujuan memakai `nik_kar`, `jenis_simpanan`, `potongan` baris itu untuk `m_simpanan_aktif`. **Tanpa perubahan PHP, tanpa trigger.** `remarks` = `SECURE_LINK` untuk penelusuran |
| Konsistensi dua database | Kunci idempotensi intake = turunan id link: kirim ulang setelah gangguan selalu menghasilkan dokumen yang sama (ledger) | Tidak ada transaksi lintas database |
| Kelayakan anggota | Dari data live: status AKTIVE tanpa tanggal keluar, tepat satu potongan Simpanan Wajib aktif, tidak ada pengajuan simpanan OPEN, nomor WhatsApp terdaftar dengan format valid | Menggantikan `pss_member_evidence`/`pss_calendar` sintetis yang tidak punya sumber resmi |
| Periode berlaku | Bulan berikutnya, nominal baru harus lebih besar (aturan yang sama dengan PWA) | Satu aturan di domain |
| PDF bukti | Dirender ulang dari *envelope* terenkripsi (AES-256-GCM) yang disimpan di `kkisi_pss` | Kontainer tidak punya penyimpanan file permanen |
| Pengiriman | WhatsApp: template **link** (utility, tombol URL) + template **OTP** (authentication). SMTP opsional untuk link dan konfirmasi. Console juga bisa "salin link" | K-01 |
| Operator | Sesi console + file policy (peran → PSS role, perusahaan → cabang), audit per aksi | Komponen yang sudah ada |

### Masa aktif link pribadi (17 Desember 2026)

Kebijakan `KKISI-PSW-2026-V1@1.1.0` menetapkan **7 hari (168 jam)** sejak server menerbitkan link baru Simpanan Wajib. Server menyimpan `expires_ms = created_ms + 604800000` untuk setiap link. Contohnya, link terbit 17 Desember pukul 10.00 WIB kedaluwarsa 24 Desember pukul 10.00 WIB. Membuka link, meminta OTP atau mencoba lagi tidak menggeser tenggat.

Aturan ini berlaku setelah rilis kode, tanpa migrasi atau perubahan konfigurasi. Link yang sudah terbit mengikuti `expires_ms` semula. Penerbitan ulang mencabut link aktif terdahulu dan memberikan 7 hari untuk link baru. Simpanan Sukarela tetap 48 jam. Jika formulir yang dibuka sebelum rilis ditolak karena versi kebijakan berubah, muat ulang link yang masih aktif dan tinjau ulang sebelum mengirim.

Satu link hanya dapat menghasilkan satu pengajuan. Anggota dapat memverifikasi ulang untuk mengambil bukti hingga batas waktu yang sama. Tepat pada batas itu halaman publik menampilkan status kedaluwarsa dan akses OTP, pengajuan, serta bukti melalui link ditutup. Riwayat pengajuan dan bukti di konsol tetap tersedia.

Token link berisi 32 byte acak dan penyimpanan hanya menyimpan hash. OTP berisi 6 digit, berlaku 5 menit, mengizinkan maksimal 5 percobaan salah, dan pengiriman ulang dibatasi. Bukti verifikasi berlaku paling lama 15 menit atau sampai link kedaluwarsa, mana yang lebih awal. Pemegang link aktif dapat melihat nominal potongan Wajib bulanan dan tujuan OTP tersamar. OTP diperlukan untuk melihat data anggota lainnya dan mengirim pengajuan.

## 3. Alur

1. Supervisor membuka **Console → KOSIPA → Pengajuan simpanan (link aman)**, mencari anggota, memilih Simpanan Wajib, klik **Buat & kirim** (WhatsApp; email jika dipilih/cadangan; atau salin link).
2. Anggota membuka link, melihat **potongan Simpanan Wajib saat ini**, lalu meminta dan memasukkan kode verifikasi dari WhatsApp.
3. Setelah kode terverifikasi, anggota mengisi nominal baru, persetujuan, dan tanda tangan.
4. Kirim → baris `OPEN` di KOSIPA + bukti PDF bisa diunduh + konfirmasi email jika tersedia.
5. Admin KOSIPA menyetujui/menolak di layar pengajuan mobile seperti biasa.

## 4. Fase & estimasi

| Fase | Isi | Pelaksana | Estimasi |
|---|---|---|---|
| F1 | Mode production di kode: store `kkisi_pss`, layanan, jembatan intake, provider WhatsApp + SMTP, console kirim link, halaman anggota (hero potongan), tes | Claude | 2–3 hari kerja |
| F2 | Provisioning DB `n1608204_kkisi_pss` + akun `nxpss` + tabel (via UAPI, pola console store) | Claude, **dengan persetujuan owner** | ½ hari |
| F3 | Meta: nomor WhatsApp bisnis terdaftar di Cloud API, *System User* access token permanen, dua template diajukan & disetujui; SMTP: akun email pengirim | Owner (Claude menyiapkan teks template) | Template 1–24 jam (bisa sampai 2 hari) |
| F4 | Deploy ke .178 dengan flag OFF → aktifkan untuk operator uji → UAT dengan 2–3 anggota sungguhan (terima WA, OTP, ajukan, setujui di KOSIPA) | Claude + owner | 1–2 hari |
| F5 | Pilot satu bagian/cabang, rekonsiliasi harian, lalu dibuka bertahap | Owner + operator | ±1 minggu |

**Total kalender realistis: 1–2 minggu**, terutama ditentukan oleh persetujuan template Meta dan UAT. Kode (F1) bisa selesai lebih dulu dan menunggu kredensial.

## 5. Yang dibutuhkan dari owner

- [ ] Persetujuan F2 (DB + akun baru, hanya di database fitur sendiri).
- [ ] WhatsApp Cloud API: **Phone Number ID**, **WhatsApp Business Account ID**, **access token permanen** (System User, izin `whatsapp_business_messaging`), dan persetujuan dua template (teks disiapkan di §7).
- [ ] SMTP cadangan: host, port, user, password, alamat pengirim (mis. `noreply@kkisitb2.id`).
- [ ] Daftar akun console yang boleh membuat link (peran + cabang) untuk file policy.
- [ ] Anggota uji untuk UAT (nomor WhatsApp aktif).

Semua rahasia hanya disimpan di `.env.production` server (mode 600); tidak pernah di repo atau di chat.

## 6. Risiko & mitigasi

| Risiko | Mitigasi |
|---|---|
| Nomor HP di `m_anggota.no_telp` kosong/salah format | Normalisasi 08…→628…; penerbitan link pribadi memerlukan nomor valid, termasuk untuk salin link dan kirim link melalui email |
| Template Meta ditolak/tertunda | Verifikasi persetujuan template OTP sebelum aktivasi. Bila pengiriman OTP gagal, kode dibatalkan dan anggota perlu meminta kode baru |
| Anggota juga mengajukan lewat aplikasi lama/PWA bersamaan | Intake mengunci baris `m_anggota` dan menolak bila ada pengajuan OPEN untuk jenis yang sama |
| Gangguan antara tulis legacy dan simpan bukti | Idempotensi intake: kirim ulang menghasilkan dokumen yang sama; link baru dikonsumsi setelah bukti tersimpan |
| Kuota koneksi DB hosting | Pool fitur 2 koneksi pada akun sendiri; reader/intake memakai pool yang sudah ada |

## 7. Draf template WhatsApp (diajukan owner di Meta)

- **`kkisi_link_simpanan_wajib`** (kategori *Utility*, bahasa `id`): "Halo {{1}}, berikut link aman untuk mengajukan kenaikan Simpanan Wajib Anda di Koperasi KKISI Tambun 2. Link berlaku sampai {{2}} dan hanya untuk Anda. Jangan bagikan link ini." Tombol URL dinamis: `https://smart.kkisitb2.id/simpanan-sukarela?k={{1}}` (Meta hanya menambah sufiks di akhir URL, jadi token tidak bisa di fragmen `#`). Halaman langsung memindahkan token ke memori dan menghapusnya dari address bar (`history.replaceState`), `Referrer-Policy: no-referrer`, dan nginx tidak mencatat access log untuk path ini.
- **`kkisi_otp`** (kategori *Authentication*, bahasa `id`, tombol *Copy code*): teks standar Meta "{{1}} adalah kode verifikasi Anda. Demi keamanan, jangan bagikan kode ini." dengan masa berlaku 5 menit.

## 8. Rollback

`PSS_INTAKE_ENABLED=0` menghentikan pembuatan link dan pengiriman baru (bukti yang sudah ada tetap bisa diunduh). Mematikan `PSS_PRODUCTION=1` menutup semua halaman (404). Database `kkisi_pss` dan baris `OPEN` di KOSIPA tidak pernah dihapus untuk "membatalkan" rilis; pengajuan yang sudah masuk diproses/ditolak di KOSIPA.

## 9. Status implementasi (1 Des 2026)

**F1 selesai di branch `feat/pss-secure-link-production-20261201`:**
- Kode: `apps/web/src/infrastructure/public-savings/production/` (config, legacy reader, layanan, WhatsApp Cloud API, runtime), cabang production di `http.ts`, halaman anggota (token `?k=`, tujuan OTP tersamar, hero potongan Wajib), workbench console (kanal kirim, Wajib saja), policy operator lewat `PSS_OPERATOR_POLICY_JSON`, artifact store ke tabel `pss_blob`, email `LINK` + waktu WIB, intake `remarks=SECURE_LINK`.
- Skema: `integration/public-savings/production/001_kkisi_pss.sql` (7 tabel, idempoten, tanpa DROP/DELETE/akses `smart_kopkar`).
- Skrip: `deploy/genesis/provision-secure-link-db.sh` (F2) dan `deploy/genesis/enable-secure-link.sh` (aktivasi), plus blok nginx tanpa access log.
- Tes: `tests/pss-production-db.test.mjs` di MariaDB 10.11.19 dengan hak akun SELECT/INSERT/UPDATE (alur penuh, fallback email, retry intake, revoke/lock/expired, akun tidak bisa DELETE/ALTER) dan `tests/pss-production-unit.test.mjs` (konfigurasi, nomor HP, payload template, HTTP origin/host, policy).

Catatan desain production: link tidak dibatasi per cabang (satu koperasi; semua perusahaan dipetakan ke satu cabang di policy). Konfirmasi setelah pengajuan hanya via email (WhatsApp butuh template ketiga).

**Berikutnya:** F2 (persetujuan owner), deploy image ke .178 (fitur OFF), kredensial Meta/SMTP, aktivasi, UAT.
