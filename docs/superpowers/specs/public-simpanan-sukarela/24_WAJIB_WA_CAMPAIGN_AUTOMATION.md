# 24 — Otomasi kirim WhatsApp link kenaikan Simpanan Wajib

**Tanggal:** 29 Desember 2026 · **Status:** RENCANA. Belum ada kode, env, atau perubahan DB.
**Lanjutan dari:** [23 — Link Simpanan Wajib di console](23_LINK_SIMPANAN_WAJIB_CONSOLE.md)

## Ringkasan

Meta Cloud API langsung masih gagal (error `132001`). Gateway api.co.id untuk nomor yang sama bisa mengirim. Template link bersama di api.co.id sudah disetujui. Jadi bot yang sudah ada di console dapat dipakai sekarang setelah satu rilis env (Fase 0).

Bot itu belum cocok untuk menjalankan kampanye ±900 anggota tanpa ditunggui. Jalannya digerakkan oleh tab browser petugas. Bot terhenti oleh pembatas internalnya sendiri, mengirim ulang pada hari berikutnya, dan tidak tahu apakah pesan sampai ke ponsel. Rencana ini menambahkan **kampanye server-side** yang berjalan sendiri sesuai jadwal dan kuota. Kampanye bisa dijeda, dilanjutkan, dan diaudit dari satu halaman.

## 1. Audit bot WhatsApp yang ada

### 1.1 Apa yang ada

"Bot" yang dimaksud adalah panel **Kirim otomatis lewat WhatsApp API** di `/console/kosipa/simpanan/link-wajib`, bagian dari aplikasi `genesis-web` di .178.

| Lapisan | File | Fungsi |
|---|---|---|
| UI | `apps/web/src/components/console/kosipa/WajibBlastPanel.tsx` | Pratinjau, konfirmasi, loop batch di browser, tombol stop |
| API | `apps/web/src/infrastructure/console/wajib-link.ts` → `/api/kosipa/wajib-link/blast` | GET status, POST satu batch (sesi + CSRF) |
| Aplikasi | `packages/application/src/kosipa/wajib-link.ts` (`sendWajibBlastBatch`) | Validasi, pemilihan mode, dedup 24 jam, kirim satu per satu, audit |
| Provider | `apicoid-whatsapp.ts` (api.co.id), `meta-whatsapp-blast.ts` (Meta langsung) | Dipilih lewat `KOSIPA_WA_BLAST_PROVIDER` |
| Link pribadi | `secure-link-blast.ts` | Terbitkan link per anggota (spec 22), catat pengiriman, cabut bila gagal |
| Status kirim | `console_audit_event` (`kosipa.wajib_link.sent/skipped/failed`) | Tidak ada tabel khusus |

Kontainer lain di server, `bsn-omnichannel-*` (`/opt/omnichannel`), adalah produk BSN dan bukan bot KKISI. Rencana ini tidak menyentuhnya.

### 1.2 Kondisi live di .178 (dicek 29 Des 2026, read-only)

| Hal | Nilai |
|---|---|
| Image | `genesis-web:21e799f0-20261228-otp-email` |
| Provider blast | `KOSIPA_WA_BLAST_PROVIDER=meta`. Pengiriman template gagal `132001` sehingga bot berhenti di anggota pertama |
| Template | `META_WA_TEMPLATE=kkisi_kenaikan_simpanan_wajib`, `META_WA_SECURE_TEMPLATE=share_link_limit_simpanan_wajib_v3` |
| Mode uji | `KOSIPA_WA_BLAST_TEST_RECIPIENTS` terpasang, tetapi **diabaikan** karena `APP_ENV=production` (sesuai desain spec 23) |
| Daftar petugas | `KOSIPA_WA_BLAST_USER_IDS` **tidak diisi**, sehingga setiap user dengan izin lihat anggota boleh blast |
| OTP link pribadi | `PSS_OTP_CHANNEL=EMAIL` |
| Cron/timer blast | Tidak ada |

**Akun api.co.id (dicek via API, read-only):**

| Hal | Nilai |
|---|---|
| Pengirim | +62 819-7643-968 "Koperasi Suzuki TB2", `connected`, kualitas **GREEN** |
| ID Meta | `phone_number_id` 1495690540294522, WABA 1538971244762611 (sama dengan env Meta) |
| Billing | `META_DIRECT`. Meta menagih per pesan ke metode pembayaran WABA |
| Lisensi | ACTIVE, auto-renew, berakhir 9 Jan 2027 |

| Template di api.co.id | Status | Kategori | Isi | Cocok untuk |
|---|---|---|---|---|
| `kkisi_kenaikan_simpanan_wajib` | **APPROVED** | UTILITY | `{{1}}` nama, `{{2}}` batas pengajuan, tombol statis "Ajukan Kenaikan" ke `app.kkisitb2.id/simpanan-wajib` | **Link bersama** (cocok dengan `resolveBlastPlan`) |
| `kkisi_link_pribadi_simpanan_wajib` | **APPROVED** | UTILITY | `{{1}}` nama, `{{2}}` kedaluwarsa, tombol dinamis `?k={{1}}`, menyebut OTP **email** | Link pribadi |
| `share_link_limit_simpanan_wajib_v2/v3` | APPROVED | MARKETING | URL di body `{{3}}`, tanpa tombol | Link pribadi (kategori marketing: lebih mahal, kena batas marketing) |
| `kkisi_link_simpanan_wajib(_v2)`, `kkisi_otp` | REJECTED | — | — | — |

### 1.3 Temuan

| # | Tingkat | Temuan | Dampak |
|---|---|---|---|
| A1 | **Tinggi** | Provider live = Meta, yang gagal `132001` walau ID nomor/WABA sama dengan api.co.id. Akar masalahnya belum diketahui | Saat ini tidak ada pesan yang terkirim |
| A2 | **Tinggi** | `KOSIPA_WA_BLAST_USER_IDS` kosong | Setelah provider diganti, setiap user dengan izin lihat anggota bisa mengirim ke ±900 nomor |
| A3 | **Tinggi** | Mode uji tidak berlaku di production, dan tidak ada tombol "kirim uji ke nomor saya" | Uji di PRD selalu mengirim ke anggota sungguhan |
| A4 | **Tinggi** | Pembatas 60 request/10 menit menghitung request, termasuk batch yang isinya hanya "dilewati". Kursor tidak disimpan antar-run | Run 899 anggota berhenti di ±600. Run ulang harus melewati lagi 600 anggota yang sudah terkirim (60 request), sehingga kena batas lagi sebelum sampai sisa 299. Run terjebak |
| A5 | **Tinggi** | Dedup hanya 24 jam | Kampanye yang berjalan beberapa hari (karena kuota harian Meta) mengirim ulang ke penerima hari sebelumnya |
| A6 | Sedang | Run digerakkan browser | Tab ditutup atau laptop tidur berarti run berhenti. Tidak bisa dijadwalkan dan tidak ada jam kirim |
| A7 | Sedang | Tidak ada kunci antar-petugas | Dua petugas dengan pilihan yang sama bisa mengirim dobel. Saat rilis, kontainer kandidat dan live berjalan bersamaan |
| A8 | Sedang | "Terkirim" hanya berarti diterima gateway. Tidak ada webhook status | Gagal kirim ke HP (nomor bukan WA, diblokir) tidak terlihat di console |
| A9 | Sedang | Kuota harian (messaging limit tier) tidak diketahui dan tidak dibatasi di kode | Melebihi kuota memicu error `131048/131056` dan bisa menurunkan kualitas nomor |
| A10 | Sedang | Teks panel menyebut "OTP lewat WhatsApp", padahal live `EMAIL`. Peringatan "template menyebut email" justru muncul untuk template pribadi yang benar | Petugas bingung. Link pribadi hanya menjangkau anggota yang punya email (±16 %) |
| A11 | Sedang | Akun/WABA api.co.id yang sama memuat template `bsn_*` milik klien lain | Pemisahan klien dan kunci API perlu dikonfirmasi |
| A12 | Rendah | Kunci API tersimpan di file `docs/api.co.id/…` di working tree (di-exclude dari git) | Pindahkan ke password manager/secret server |
| A13 | Rendah | Tidak ada opt-out ("BERHENTI") | Praktik terbaik WhatsApp dan perlindungan kualitas nomor |

Yang sudah baik dan dipertahankan:
- Konfigurasi fail-closed.
- Kunci tidak pernah keluar ke respons atau log.
- Audit per anggota tanpa nomor, nama, atau teks.
- Mode dipilih dari status template dan dicek ulang saat kirim (`BLAST_MODE_CHANGED`).
- Kode fatal menghentikan run.
- Link pribadi dicabut bila gagal terkirim.
- Arsitektur port/adapter, sehingga provider bisa diganti lewat env.

## 2. Target

1. Petugas membuat **kampanye** sekali: penerima, jenis link, batas pengajuan, jadwal. Kirim uji ke nomor sendiri, lalu mulai.
2. Server mengirim sendiri sesuai jam kirim dan kuota harian, melanjutkan setelah restart atau rilis, dan tidak pernah mengirim dobel.
3. Satu halaman menampilkan progres, status sampai ke HP, gagal/dilewati beserta alasan, dan tombol **Jeda / Lanjutkan / Batalkan / Kirim ulang yang gagal**.
4. Kampanye berhenti sendiri bila ada tanda bahaya (kunci ditolak, batas spam, gagal beruntun).

Di luar lingkup: chatbot tanya-jawab, perubahan data Simpanan Wajib (tetap lewat pengajuan + persetujuan KOSIPA), dan Meta langsung (Fase 4).

## 3. Desain

### 3.1 Alur dan peran

```
Petugas (maker)                        Penyetuju (checker, role 1/2)
  Buat kampanye ─► Pratinjau jumlah ─► Kirim uji ─► Ajukan ─► Setujui ─► Terjadwal
                                                                          │
Worker server (tiap 15 dtk, satu pemegang lease)                          ▼
  dalam jam kirim & kuota? ─► ambil N penerima PENDING ─► kirim ─► SENT/FAILED/SKIPPED
  kode fatal / gagal beruntun ─► HALTED + notifikasi        api.co.id webhook ─► DELIVERED/READ/FAILED
```

- Kampanye di atas 50 penerima wajib disetujui user lain (maker-checker). Untuk ≤50, pembuat boleh menyetujui sendiri bila ada di daftar penyetuju.
- Daftar penerima **dibekukan** saat kampanye dibuat (snapshot ID anggota). Jumlah yang disetujui sama dengan jumlah yang dikirim. Nomor dibaca segar dari `m_anggota` saat kirim dan tidak disimpan mentah.

### 3.2 Status

**Kampanye:**

```
DRAFT → PENDING_APPROVAL → SCHEDULED → RUNNING ⇄ PAUSED → COMPLETED
                                         │           └──► CANCELLED
                                         └─► HALTED (perbaiki penyebab → Lanjutkan)
```

**Penerima:**

```
PENDING → CLAIMED → SENT → DELIVERED → READ
   │         ├─► FAILED_RETRY (maks 3×, jeda 1/5/30 menit) → PENDING
   │         ├─► FAILED (permanen, dengan kode)
   │         └─► UNCERTAIN (lease habis saat CLAIMED; tidak dikirim ulang otomatis)
   └─► SKIPPED (NO_PHONE / INVALID / RECENT_OTHER_CAMPAIGN / OPTED_OUT / PENDING_CONFLICT / CONTACT_MISSING)
```

Idempoten: klaim dilakukan dengan `UPDATE … SET status='CLAIMED' WHERE status='PENDING'` (atomik), dan kunci unik `(campaign_id, member_id)` mencegah penerima ganda. `UNCERTAIN` dipilih ketimbang kirim ulang, karena pesan dobel lebih merugikan daripada satu pesan yang harus dikirim ulang manual.

### 3.3 Aturan default (bisa diubah per kampanye)

| Aturan | Default | Alasan |
|---|---|---|
| Jam kirim | 08.00–20.00 WIB, Senin–Sabtu | Sopan dan mengurangi laporan spam |
| Kecepatan | 20 pesan/menit (jeda 3 dtk) | Jauh di bawah batas throughput Cloud API. Antrean stabil |
| Kuota harian | **250 penerima unik** sampai tier nomor dikonfirmasi | Batas awal Meta untuk bisnis yang belum naik tier. 899 anggota ≈ 4 hari kirim |
| Dedup lintas kampanye | Lewati anggota yang SENT di kampanye sejenis dalam 7 hari | Pengganti aturan 24 jam |
| Auto-stop | Kode fatal (401/403/429, `131048`, `131056`, `132001`, `190`), atau ≥10 gagal dari 50 kiriman terakhir | Melindungi kualitas nomor |
| Template | Hanya yang APPROVED dan cocok dengan link | Dipertahankan dari bot lama |

### 3.4 Penyimpanan (DB console, `DATABASE_URL_CONSOLE`)

Tabel baru berada di DB console, bukan di `smart_kopkar`. SQL disiapkan sebagai `apps/web/db/console/00X_wa_campaign.sql` dan **dijalankan manual oleh owner** setelah direview (aturan produksi).

| Tabel | Isi utama |
|---|---|
| `wa_campaign` | `id`, `code`, `link_kind` (SHARED/SECURE), `template_name`, `template_lang`, `params_json` (batas pengajuan), `status`, `created_by`, `approved_by`, `approved_at`, `starts_at`, `send_window` (jam, hari), `daily_cap`, `rate_per_min`, `halted_code`, `lease_owner`, `lease_until`, timestamp |
| `wa_campaign_recipient` | PK `(campaign_id, member_id)`, `status`, `attempts`, `next_attempt_at`, `provider_msg_id`, `error_code`, `claimed_at`, `sent_at`, `delivered_at`, `read_at`, `link_ref` (link pribadi) |
| `wa_suppression` | `phone_hmac`, `reason` (OPT_OUT/NOT_WHATSAPP/BLOCKED), `created_at` |

Audit `kosipa.wajib_link.*` tetap ditulis. Kolom status di halaman Link Wajib tetap terbaca seperti sekarang.

### 3.5 Worker

- Berjalan **di dalam proses `genesis-web`**, diaktifkan dengan `KOSIPA_WA_CAMPAIGN_WORKER=1`. Ia memakai rilis dan image yang sama, sehingga `activate.py` tidak berubah. Mekanisme start (instrumentation Next) dicek dulu di dokumentasi Next versi repo sebelum ditulis.
- Hanya satu pemegang **lease** per kampanye (`lease_until` = sekarang + 60 dtk, diperpanjang tiap tick). Kontainer kandidat saat rilis tidak ikut mengirim karena lease dipegang kontainer live. Kalau live mati, kandidat mengambil alih setelah 60 dtk.
- Opsi berikutnya bila perlu: service compose terpisah `genesis-wa-worker` dari image yang sama.

Opsi yang ditolak: **api.co.id `/broadcast/send`**. Variabelnya sama untuk semua penerima (tidak bisa nama per anggota atau link pribadi), dedup dan audit per anggota hilang, dan antrean berada di luar kendali kita.

### 3.6 Status sampai ke HP (Fase 3)

- Endpoint `POST /api/webhooks/apicoid` menerima event status pesan, dicocokkan lewat `provider_msg_id`, lalu mengubah status menjadi DELIVERED/READ/FAILED.
- Syarat: dokumentasi format dan **tanda tangan** webhook api.co.id. Koleksi Postman hanya memuat daftar/aktifkan webhook. Tanpa verifikasi tanda tangan, endpoint tidak diaktifkan.
- Pesan masuk "BERHENTI"/"STOP" ditambahkan ke `wa_suppression` dan ke blacklist api.co.id (`PATCH /customers/{id}/blacklist`).
- Form Webhooks Meta (tangkapan layar sebelumnya) tetap **tidak diisi** selama provider = api.co.id.

### 3.7 Halaman operator

Tab baru **Kampanye WhatsApp** di halaman Link Simpanan Wajib:

1. **Buat:** pilih anggota (filter dan centang yang sudah ada, atau "semua anggota aktif"), jenis link, batas pengajuan, jadwal mulai, jam kirim, kuota harian. Pratinjau menampilkan total, nomor valid, yang akan dilewati per alasan, dan **estimasi selesai** (hari).
2. **Kirim uji:** pesan dengan isi persis untuk satu anggota contoh dikirim ke nomor uji (`KOSIPA_WA_CAMPAIGN_TEST_RECIPIENTS`, berlaku juga di production). Uji wajib berstatus SENT dalam 2 jam terakhir sebelum tombol **Ajukan** aktif.
3. **Setujui:** penyetuju melihat ringkasan dan pratinjau yang sama.
4. **Pantau:** progres, hari ini x/250, jadwal kirim berikutnya, terkirim/sampai/dibaca/gagal/dilewati, daftar masalah (nama + NIK tersamar + alasan berbahasa Indonesia). Tersedia tombol Jeda, Lanjutkan, Batalkan, Kirim ulang yang gagal/tidak pasti, dan Unduh laporan CSV (tanpa nomor HP).
5. **Notifikasi:** email ke owner saat HALTED dan COMPLETED (SMTP `noreply@` yang sudah ada).

Panel kirim otomatis yang lama tetap ada untuk kiriman kecil (≤10 anggota).

## 4. Tahapan

| Fase | Isi | Perkiraan | Perlu |
|---|---|---|---|
| **0 — Aktifkan bot sekarang** (tanpa kode) | Set `KOSIPA_WA_BLAST_USER_IDS`. Ganti `KOSIPA_WA_BLAST_PROVIDER=apicoid` + `APICOID_API_KEY`, `APICOID_WA_SENDER=628197643968`, `APICOID_WAJIB_TEMPLATE=kkisi_kenaikan_simpanan_wajib`, `APICOID_SECURE_TEMPLATE=kkisi_link_pribadi_simpanan_wajib`. Rilis env-only. Cek GET status = TEMPLATE | ½ hari | OK owner, daftar user ID |
| **1 — Perbaikan bot lama** | Kirim uji di PRD. Pembatas menghitung pesan, bukan request. Dedup 7 hari. Allow-list wajib di PRD (fail-closed). Perbaiki teks OTP/email (A10). Tampilkan penghitung harian | 1–1,5 hari | — |
| **2 — Kampanye server-side** | Tabel (SQL manual), domain/aplikasi kampanye, worker + lease, halaman Kampanye, maker-checker, laporan CSV, tes unit + DB + browser | 3–4 hari + UAT | Owner menjalankan SQL |
| **3 — Status HP & opt-out** | Webhook api.co.id (bila ada tanda tangan), suppression, auto-stop kualitas, email notifikasi | 1,5–2 hari | Dokumen webhook api.co.id |
| **4 — Meta langsung** (parkir) | Cari akar `132001`, isi form Webhooks Meta, lalu pindah provider hanya lewat env | — | Akses WhatsApp Manager |

**Batas Fase 0** (sampai Fase 1 rilis):
- Uji di PRD pasti mengirim ke anggota sungguhan. Pakai satu anggota aktif yang bersedia (misalnya staf), bukan nomor owner. Nomor owner tidak termasuk 899 anggota aktif.
- Kirim per kelompok **≤250 anggota per hari**, gunakan filter bagian/lokasi, agar tidak kena A4/A5 dan kuota Meta.
- Jangan centang "Kirim ulang" pada hari berikutnya, dan pilih kelompok yang belum dikirimi.

## 5. Keputusan yang dibutuhkan dari owner

| # | Keputusan | Rekomendasi |
|---|---|---|
| K1 | Kampanye memakai api.co.id (biaya per pesan ditagih Meta ke WABA; pastikan ada metode pembayaran) | Ya |
| K2 | Jenis link untuk kampanye massal | **Link bersama** (login S-MART). Link pribadi hanya menjangkau anggota yang punya email selama OTP = EMAIL |
| K3 | Tanggal batas pengajuan untuk `{{2}}` | Diisi owner |
| K4 | Jam kirim dan kuota harian | 08.00–20.00 WIB, Senin–Sabtu, 250/hari sampai tier dicek di WhatsApp Manager |
| K5 | User ID pembuat dan penyetuju | Diisi owner |
| K6 | Persetujuan tabel baru di DB console (SQL direview, dijalankan manual) | Ya |
| K7 | Pemisahan akun api.co.id dari template/klien BSN, dan rotasi kunci API | Konfirmasi dengan api.co.id |

## 6. Kriteria selesai

- Kampanye 899 anggota berjalan beberapa hari tanpa tab browser terbuka. Tidak ada penerima yang menerima lebih dari satu pesan, termasuk saat restart dan rilis di tengah jalan (diuji dengan dua worker bersamaan).
- Tidak ada pengiriman di luar jam kirim, dan tidak ada hari yang melebihi kuota.
- Jeda berlaku dalam ≤15 detik. Lanjutkan meneruskan dari penerima berikutnya.
- Kode fatal menghentikan kampanye menjadi HALTED dalam satu tick dan mengirim email notifikasi.
- Kirim uji wajib sebelum Ajukan. Kampanye >50 penerima tidak bisa disetujui pembuatnya sendiri.
- Respons API, log, audit, dan CSV tidak memuat nomor HP mentah, kunci, atau teks pesan.
- Tes: unit (state machine, kuota, jam kirim, dedup), DB (klaim atomik, lease), browser (alur buat → uji → setujui → pantau → jeda).
