# 23 — Link Simpanan Wajib di console (share-only)

**Tanggal:** 1 Desember 2026 · **Halaman:** `/console/kosipa/simpanan/link-wajib` (menu KOSIPA → "Link Simpanan Wajib")

## Ringkasan

Admin KOSIPA membagikan **satu link** ke halaman PWA Anggota `<MEMBER_APP_ORIGIN>/simpanan-wajib`. Anggota masuk dengan akun S-MART sendiri, melihat potongan Simpanan Wajib aktif, lalu mengajukan kenaikan; persetujuan tetap di layar pengajuan mobile KOSIPA legacy. Fitur ini **tidak menulis data bisnis**, tidak memakai token per anggota, dan tidak mengubah skema.

| Bagian | Isi |
|---|---|
| Akses | Halaman: `kosipa.savings.view`. Daftar anggota + antrian kirim: juga `kosipa.member.view`. Ekspor CSV: `kosipa.report.export` (allow-list ekspor KOSIPA). Peran KASIR/CASHIER tidak pernah mendapat capability KOSIPA (`isCashierRoleName`, `resolveConsoleAccess`). Halaman dan API memeriksa capability sendiri. |
| Konfigurasi | `MEMBER_APP_ORIGIN` (contoh `https://app.kkisitb2.id`), wajib HTTPS di production. Tidak di-set atau tidak valid → halaman menampilkan "Link belum dikonfigurasi" (fail closed). |
| Daftar anggota | Anggota aktif menurut aturan legacy KOSIPA (`kd_group` ANGGOTA/BMP/KOPERASI, `status_pot_wajib > 0`, `status_anggota = 'AKTIVE'`), reader KOSIPA (SELECT), terpaginasi server-side (10/25/50), filter nama/NIK, bagian, lokasi, "nomor WA valid saja". Semua parameter terikat, setiap query ber-LIMIT. Nomor mentah tidak pernah dikirim ke browser pada daftar (hanya tersamar). |
| Seleksi | Per baris, "pilih semua di halaman ini" (indeterminate), "pilih semua hasil filter" disimpan sebagai kriteria + daftar pengecualian (bukan ribuan ID), "Batalkan pilihan". Ringkasan X dipilih / Y nomor valid / Z dilewati. |
| Kirim | Antrian berurutan: satu `wa.me/62…?text=` per klik ("Kirim berikutnya" / "Lewati"), anggota tanpa nomor valid otomatis dilewati dengan alasan, progres X/N (aria-live), bisa dilanjutkan setelah refresh selama sesi berlaku (sessionStorage, tanpa nomor telepon). Nomor ternormalisasi hanya diambil per batch untuk anggota yang dipilih. |
| Ekspor | CSV `nama, nomor_whatsapp (62…), pesan` untuk broadcast list WhatsApp Business; hanya nomor valid, maksimal 5.000 baris, sel formula dinetralkan. |
| Audit | Console audit store yang sudah ada: `kosipa.wajib_link.copy`, `.share`, `.sent`, `.skipped` (per anggota, `member:<id>`), `.export` (jumlah baris), `.denied`. Detail tanpa nomor telepon, nama, atau NIK. |
| Status kirim permanen | Dibaca dari event `sent/skipped` terakhir per anggota di audit store (append-only, index `ix_audit_subject`). **Tidak perlu tabel baru**, jadi tidak ada SQL untuk owner. |

## Kirim otomatis lewat WhatsApp API (api.co.id) — 11 Desember 2026

Panel **"Kirim otomatis lewat WhatsApp API"** di bawah bar seleksi mengirim link ke anggota terpilih tanpa membuka WhatsApp satu per satu. Gateway: **api.co.id Chat Gateway** (`https://chat.api.co.id/api/v1/public`, Bearer API key; referensi `docs/api.co.id/Api.co.id-Chat-Gateway.postman_collection.json`). Nomor pengirim: **+62 819-7643-968 "Koperasi Suzuki TB2"**.

| Bagian | Isi |
|---|---|
| Mode | Ditentukan server dari status template di api.co.id (cache 60 detik). **TEMPLATE** bila template `APICOID_WAJIB_TEMPLATE` berstatus `APPROVED`: body `{{1}}` = nama anggota, `{{2}}` = batas pengajuan pilihan admin ("31 Desember 2026, 23.59"), tombol URL = link (`{{n}}` penuh = link utuh; `https://host/{{n}}` = sisa link). **MESSAGE** bila template belum disetujui: teks dari kolom pesan (tanpa `{link}`) sebagai pesan interaktif `cta_url` dengan tombol "Ajukan Kenaikan" ke link. Template disetujui tetapi tidak cocok (variabel header, >2 variabel body, URL ke host lain) → panel menolak, tidak diganti diam-diam. |
| Batas WhatsApp | Mode MESSAGE hanya sampai ke anggota yang chat ke nomor koperasi dalam 24 jam terakhir (aturan Meta untuk pesan bebas). Blast massal butuh template disetujui. |
| Alur | Admin memilih anggota → isi batas pengajuan (mode TEMPLATE) → pratinjau → konfirmasi inline → browser mengirim batch berurutan (`POST /api/kosipa/wajib-link/blast`, ≤10 anggota per request, jeda 400 ms per pesan) sampai selesai atau "Hentikan". Tidak ada job latar belakang. Mode yang dipratinjau harus sama dengan mode server (`BLAST_MODE_CHANGED`). |
| Guard | Sesi + CSRF + `kosipa.savings.view` + `kosipa.member.view`; allow-list opsional `KOSIPA_WA_BLAST_USER_IDS`; throttle 60 request/10 menit per user; anggota dengan status terakhir *Dikirim* < 24 jam dilewati kecuali "Kirim ulang" dicentang; error auth/rate limit/outage menghentikan run (`halted`). |
| Mode uji | `KOSIPA_WA_BLAST_TEST_RECIPIENTS` (maks. 20 nomor 62…): hanya nomor itu yang dikirimi. **Wajib di luar `APP_ENV=production`**, jadi salinan data anggota lokal tidak pernah mengirim ke anggota sungguhan. |
| Audit | `kosipa.wajib_link.sent` (`channel: api_co_id`, `mode`, `ref` = message id), `kosipa.wajib_link.failed` (kode error), `.skipped` (EMPTY/INVALID). Lewatan RECENT/uji tidak diaudit agar status permanen tidak tertimpa. Tanpa nomor, nama, atau teks pesan. Kolom "Status kirim" kini juga menampilkan **Gagal**. |
| "Terkirim" | Berarti diterima api.co.id, belum tentu sampai ke HP. Status pengiriman (delivered/read/gagal Meta) dicek di dasbor api.co.id. |

Env (server saja; API key tidak pernah ke browser; semua fail closed):

```
KOSIPA_WA_BLAST_ENABLED=true
APICOID_API_KEY=apic_...
APICOID_WA_SENDER=628197643968
APICOID_WAJIB_TEMPLATE=kkisi_kenaikan_simpanan_wajib     # default
APICOID_WAJIB_TEMPLATE_LANG=id                           # default
# APICOID_BASE_URL=https://chat.api.co.id                # default, HTTPS wajib
# KOSIPA_WA_BLAST_USER_IDS=12,34                         # opsional; kosong = semua yang boleh melihat daftar anggota
# KOSIPA_WA_BLAST_TEST_RECIPIENTS=6281...                # mode uji; wajib di luar production
```

**Provider Meta langsung** (`KOSIPA_WA_BLAST_PROVIDER=meta`, `apps/web/src/infrastructure/console/meta-whatsapp-blast.ts`): nomor yang sama dikirim langsung ke Cloud API (`graph.facebook.com/{phone-number-id}/messages`), seperti secure link (dok. 22). Jendela 24 jam dihitung Meta, jadi anggota yang chat ke nomor koperasi tetap bisa menerima pesan bebas walau api.co.id tidak mencatat chat-nya. Env: `META_WA_ACCESS_TOKEN` (System User token, izin `whatsapp_business_messaging` + `whatsapp_business_management`), `META_WA_PHONE_NUMBER_ID=1495690540294522`, `META_WA_WABA_ID=1538971244762611`, opsional `META_WA_TEMPLATE`, `META_WA_TEMPLATE_LANG`, `META_WA_API_VERSION` (v21.0). Meta menerima pesan (wamid) sebelum terkirim; kegagalan susulan (mis. 131047 di luar jendela) hanya datang lewat webhook.

Kode: `packages/domain/src/kosipa/wajib-link.ts` (aturan murni), `packages/application/src/kosipa/wajib-link.ts` (`wajibBlastStatus`, `sendWajibBlastBatch`, `resolveBlastPlan`), `apps/web/src/infrastructure/console/apicoid-whatsapp.ts` (adapter + config), `apps/web/src/components/console/kosipa/WajibBlastPanel.tsx`. Tes: `apps/web/tests/kosipa-wajib-blast.test.mjs` + bagian blast di tes domain/application.

**Template baru `kkisi_kenaikan_simpanan_wajib` (disiapkan 11 Des 2026, menggantikan `share_link_limit_simpanan_wajib`).** Template lama dibuat dari teks secure link (menyebut "tautan pribadi", "berlaku hingga" dan "OTP email", dengan tombol `{{3}}`) dan ternyata tidak pernah ada di Meta. Template baru: kategori Utility, bahasa `id`, tombol URL **statis** (link sama untuk semua anggota, jadi tanpa parameter; kode menolak URL statis yang tidak sama dengan link).

| Bagian | Isi |
|---|---|
| Header (teks) | Pengajuan Kenaikan Simpanan Wajib |
| Body | Halo Bapak/Ibu {{1}},<br><br>Koperasi KKISI Tambun 2 membuka pengajuan kenaikan potongan Simpanan Wajib melalui aplikasi S-MART. Pengajuan dibuka hingga {{2}} WIB.<br><br>Cara mengajukan:<br>1. Tekan tombol Ajukan Kenaikan di bawah.<br>2. Masuk dengan akun S-MART Anda sendiri.<br>3. Periksa potongan Simpanan Wajib saat ini, lalu isi nominal baru.<br><br>Kenaikan berlaku mulai bulan berikutnya setelah disetujui pengurus. Jangan berikan kata sandi atau kode akun Anda kepada siapa pun. |
| Contoh variabel | {{1}} Budi Santoso · {{2}} 31 Desember 2026, 23.59 |
| Footer | Koperasi KKISI Tambun 2 |
| Tombol URL | "Ajukan Kenaikan" → `https://app.kkisitb2.id/simpanan-wajib` |

Meta dapat mengubah kategori ke Marketing bila menilai isinya ajakan; pengiriman tetap jalan, hanya tarif dan batas frekuensi per penerima yang berbeda.

## Blast dengan link pribadi tanpa login (secure link) — 11 Desember 2026

Panel blast punya pilihan **Jenis link**: *Link bersama* (di atas) atau **Link pribadi tanpa login**. Untuk link pribadi, server memproses setiap anggota terpilih sebagai berikut:
1. Membuat secure link (dok. 22) lewat `issueLink(memberId, operator, 'COPY')`. Service ini tidak mengirim apa pun, dan link aktif lama anggota itu dicabut.
2. Mengirimnya lewat gateway blast. Mode TEMPLATE dipakai bila `META_WA_SECURE_TEMPLATE` disetujui (body {{1}} nama, {{2}} jam berakhir; tombol `https://smart.kkisitb2.id/simpanan-sukarela?k={{1}}` dengan token sebagai sufiks). Selain itu pesan `cta_url` dari `secureMessageBody`.
3. Mencatat pengiriman ke `pss_delivery` (`recordLinkDelivery`).
4. Bila kirim gagal, **mencabut link itu lagi**, sehingga tidak ada token aktif yang tidak terkirim.

| Bagian | Isi |
|---|---|
| Syarat | `PSS_PRODUCTION=1`, `PSS_OPERATOR_AUTH=CONSOLE`, dan policy operator yang memberi user itu `ISSUE_LINK`, persis seperti layar *Link pengajuan simpanan*. Diperiksa ulang setiap request (`secure-link-blast.ts`). Tidak terpenuhi → opsi nonaktif dengan alasannya. |
| Dilewati per anggota | Alasan dari service: `PENDING_CONFLICT` (pengajuan belum diputuskan), `ASSISTED_REQUIRED`, `MEMBER_INACTIVE`, `MEMBER_UNAVAILABLE`, **`CONTACT_MISSING` (tidak ada email valid untuk OTP; ±84 % anggota)**. Ditambah aturan blast biasa (nomor WA, 24 jam, nomor uji). |
| Berhenti | `ACTIVATION_BLOCKED` (intake OFF) atau service secure link tidak dapat dihubungi → run berhenti (`halted`). |
| Audit | `kosipa.wajib_link.sent/failed/skipped` dengan `link: secure`; di sisi secure link: `LINK_ISSUED` (actor `console:<userId>`), `pss_delivery`, pencabutan. Tanpa token, nama, atau nomor. |
| Template | `kkisi_link_pribadi_simpanan_wajib` (Utility, id): header "Link Pengajuan Simpanan Wajib"; body sapaan {{1}}, ajakan membuka tautan pribadi, petunjuk OTP email, "Tautan berlaku hingga {{2}} WIB"; footer "Koperasi KKISI Tambun 2"; tombol URL "Buka Tautan Pribadi". |

Uji 11 Des 2026 (dengan persetujuan owner): link contoh untuk anggota 3129 dibuat lewat service yang sama, dikirim ke nomor uji lewat Meta, diterima, lalu dicabut.

## WhatsApp Cloud API (fase berikutnya, belum diimplementasikan di fitur ini)

Pengiriman otomatis tanpa klik admin memerlukan:
1. **WhatsApp Business Account (WABA)** atas nama koperasi, dengan **verifikasi bisnis Meta disetujui** (WABA percobaan saat ini berstatus *rejected*).
2. **Nomor pengirim** terdaftar di Cloud API (Phone Number ID).
3. **Template pesan disetujui** (kategori Utility untuk link; teks tanpa data pribadi, tombol URL ke `/simpanan-wajib`).
4. **Access token permanen** System User dengan `whatsapp_business_messaging` (+ `whatsapp_business_management` untuk mengelola template), disimpan hanya di env server.
5. Batas kuota percakapan (tier) dan kebijakan opt-in anggota.

Catatan: secure link tanpa login (dok. 22) memakai jalur Cloud API terpisah dan tetap mengikuti dokumen itu.

## Tes

`packages/domain/tests/kosipa-wajib-link.test.mjs` (origin, normalisasi 08xx/+62/62, nomor invalid/kosong, pesan & wa.me encoding, seleksi, antrian, CSV), `packages/application/tests/kosipa-wajib-link.test.mjs` (izin, guard ekspor, audit tanpa nomor), `apps/web/tests/kosipa-wajib-link.test.mjs` (menu, kasir, halaman, API), persona matrix + `staging-rbac-uat-matrix.md`, dan `apps/web/tests/kosipa-wajib-link-browser.mjs` (stack FA :3230; seleksi di 375/1440, antrian, tanpa overflow 375/768/1440).
