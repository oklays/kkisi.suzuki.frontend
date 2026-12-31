# 23 — Link Simpanan Wajib di console

**Tanggal:** 1 Desember 2026 · **Halaman:** `/console/kosipa/simpanan/link-wajib` (menu KOSIPA → "Link Simpanan Wajib")

## Memilih cara kirim

Centang anggota di tabel dan periksa jumlah pilihan. Gunakan salah satu jalur berikut untuk setiap pengiriman.

| Tombol | Tindakan |
|---|---|
| **Mulai kirim via WhatsApp** | Membuat antrean manual untuk link bersama S-MART. Tekan **Kirim berikutnya** untuk membuka chat anggota dan kirim pesan di WhatsApp. |
| **Kirim otomatis ke 1 anggota** | Bot mengirim dari nomor koperasi. Pilih **Link bersama** atau **Link pribadi tanpa login**, isi batas pengajuan jika diminta, periksa pratinjau, lalu tekan **Ya, kirim sekarang**. Jumlah pada tombol mengikuti pilihan. |

Untuk satu anggota, pastikan ringkasan menunjukkan satu pilihan. Server membaca nomor terdaftar anggota yang dipilih. Status penerimaan API belum memastikan pesan sampai ke ponsel. Membuka chat manual juga tercatat sebagai dikirim, sehingga bot dapat melewati anggota yang sama selama 24 jam.

Pada versi ini `APP_ENV=production` mengirim ke nomor anggota tanpa daftar nomor uji. Hapus `KOSIPA_WA_BLAST_TEST_RECIPIENTS` dan `PSS_DEMO_OTP_EMAIL` dari konfigurasi PRD saat beralih dari uji coba. Pada versi lama, kedua pengaturan tersebut masih dapat membatasi penerima dan mengalihkan email. Periksa kembali bahwa `testRecipients` pada status blast bernilai `null`, pengalihan demo sudah tidak aktif dan kanal OTP sesuai dengan pratinjau sebelum mengirim link pribadi.

## Masa aktif link pribadi — 17 Desember 2026

Setiap link pribadi Simpanan Wajib baru berlaku **7 hari (168 jam) sejak diterbitkan**. Broadcast membuat link per anggota. WhatsApp langsung, email dan salin manual memakai kebijakan yang sama. Waktu kedaluwarsa pada konsol dan pesan berasal dari `expiresAt` masing-masing link dan ditampilkan dalam WIB. Untuk template WhatsApp, parameter `{{2}}` berisi tanggal dan jam kedaluwarsa.

Link lama tetap mengikuti waktu yang sudah tercantum. Jika petugas menerbitkan ulang, link aktif lama dicabut. Membuka link dan meminta OTP tidak memperpanjang masa berlaku. [Kebijakan penerbitan dan akses bukti](22_PRODUCTION_SECURE_LINK_WAJIB.md#masa-aktif-link-pribadi-17-desember-2026) berlaku juga untuk simulasi Wajib.

Link bersama tetap mengarah ke login S-MART dengan batas pengajuan yang diisi petugas jika template memerlukannya. Jendela WhatsApp dan aturan pencegahan pengiriman ganda tetap 24 jam.

## OTP WhatsApp untuk link pribadi — 17 Desember 2026

Perubahan ini berlaku untuk **Link pribadi tanpa login** di panel broadcast dan untuk link pribadi yang diterbitkan dari konsol pengajuan simpanan. **Link bersama** tetap mengarah ke login S-MART. Mode simulasi lokal tetap memakai mekanisme uji masing-masing.

1. Server mengambil nomor dari `m_anggota.no_telp` berdasarkan anggota pemilik link. Nomor Indonesia dinormalisasi ke format `628…`. Anggota tanpa email dapat menerima link pribadi. Jika nomor kosong atau tidak valid, sistem melewati anggota itu.
2. Anggota membuka link dan melihat nomor tersamar, misalnya `+62 812-****-7890`. Membuka halaman belum mengirim kode. Tombol **Kirim kode verifikasi** dan **Kirim ulang kode** meminta OTP enam digit lewat WhatsApp ke nomor yang sama. Browser tidak menentukan nomor atau kanal. Perubahan nomor yang menghasilkan tujuan berbeda membatalkan link.
3. Kode berlaku 5 menit dan hanya bisa dipakai sekali. Jeda kirim ulang 60 detik, maksimal 3 permintaan per link dalam 15 menit dan 5 per anggota dalam satu jam. Kode lama gugur saat kode baru dibuat. Bila pengiriman gagal, server membatalkan kode dan menghapus hash-nya. Permintaan gagal tetap dihitung dalam batas pengiriman.
4. Email tetap tersedia untuk mengirim **link** bila dipilih petugas dan untuk konfirmasi setelah pengajuan. Dua bagian jalur OTP email ditandai `EMAIL_OTP` dan disimpan sebagai komentar di `apps/web/src/infrastructure/public-savings/production/service.ts`. Runtime mengabaikan `PSS_DEMO_OTP_EMAIL`. Link demo yang dahulu memakai email pengganti dapat perlu diterbitkan ulang karena hash kontak berbeda.

### Persiapan sebelum rilis

- OTP menggunakan WhatsApp Cloud API di layanan secure link, terpisah dari gateway broadcast. Atur `PSS_WA_PHONE_NUMBER_ID`, `PSS_WA_ACCESS_TOKEN`, `PSS_WA_TEMPLATE_LINK`, `PSS_WA_TEMPLATE_OTP` dan bahasa `PSS_WA_LANG` (default `id`). Gunakan nama template Authentication yang disetujui untuk akun pengirim, dengan kode yang sama pada isi dan tombol salin. `kkisi_otp` di contoh konfigurasi hanya contoh nama. Skrip aktivasi memerlukan `--wa-otp-template`.
- Tanpa konfigurasi template OTP, opsi link pribadi tidak tersedia dan server menolak penerbitan link baru. Aplikasi memeriksa konfigurasi lokal. Status persetujuan template OTP dan penerimaan di ponsel perlu diuji dengan nomor uji yang diizinkan sebelum broadcast.
- Periksa juga teks template **link pribadi** di penyedia broadcast (`META_WA_SECURE_TEMPLATE` atau `APICOID_SECURE_TEMPLATE`). Jika template lama menyebut email, panel memberi peringatan. Perbarui teks di penyedia atau pilih template yang sudah disetujui dengan petunjuk “Tekan Kirim kode verifikasi untuk menerima OTP di nomor WhatsApp Anda yang terdaftar di koperasi.” Kode aplikasi hanya mengubah isi pesan bebas.
- Link dan OTP kini masuk ke akun WhatsApp yang sama. Pemegang akses ke akun tersebut bisa menerima keduanya. Ingatkan anggota agar tidak meneruskan link atau kode.

### Template v2 dan v3 dengan link di isi pesan

Untuk link pribadi, aplikasi mendukung `share_link_limit_simpanan_wajib_v2` dan `share_link_limit_simpanan_wajib_v3`. Sebelum mengaktifkan salah satunya lewat `META_WA_SECURE_TEMPLATE` dan `META_WA_TEMPLATE_LANG=id`, periksa status `APPROVED` lalu pastikan pesan simulasi diterima di nomor uji. Gunakan tautan demo tanpa token anggota. Template bawaan dengan tombol URL dan link bersama tetap memakai format masing-masing.

Pada 17 Desember 2026, katalog Meta menampilkan v2 sebagai `APPROVED`, tetapi API pengiriman menolak pesan uji dengan `132001`. V2 tetap tersimpan dan masih menyebut OTP email. V3 (ID `1060774243714764`) diajukan terpisah dengan petunjuk verifikasi netral. Persetujuan template link dan persetujuan template OTP WhatsApp merupakan dua proses terpisah.

| Posisi parameter | Nilai yang dikirim server |
|---|---|
| `{{1}}` | Nama anggota |
| `{{2}}` | Batas waktu link dalam WIB |
| `{{3}}` | URL pribadi lengkap pada baris tersendiri |

Isi template v2 menampilkan parameter dalam urutan 1, 3, 2. V3 memakai urutan 1, 2, 3 dan meminta anggota mengikuti petunjuk verifikasi di layar tanpa menyebut kanal. Array parameter API tetap berurutan 1, 2, 3. Panel menampilkan penanda link pribadi tanpa tombol tambahan. Token tidak masuk ke pratinjau, hasil batch atau audit konsol.

Jika Meta menolak dengan `132001`, adapter mengosongkan cache template. Sistem mencatat kegagalan, meminta pencabutan link yang gagal dikirim dan menghentikan batch. Tidak ada pengiriman ulang otomatis. Periksa hubungan nomor pengirim dengan WABA, nama dan bahasa persis, status persetujuan, serta hasil pengiriman ke nomor uji. Jika katalog dan API pengiriman tetap berbeda, sertakan waktu UTC, ID template, ID pengirim dan `fbtrace_id` saat menghubungi dukungan Meta. Jangan sertakan token, kode OTP atau URL pribadi.

## Ringkasan link bersama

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
| Lingkungan selain PRD | Wajib mengatur `KOSIPA_WA_BLAST_TEST_RECIPIENTS` (maksimal 20 nomor 62…). Hanya nomor dalam daftar itu yang dapat menerima pesan otomatis. Daftar kosong atau tidak valid menonaktifkan bot di lingkungan tersebut. |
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
2. Mengirimnya lewat gateway blast. Untuk format v2 dan v3 lihat bagian template di atas. Pada format bertombol, mode TEMPLATE dipakai bila `META_WA_SECURE_TEMPLATE` disetujui (body {{1}} nama, {{2}} jam berakhir; tombol `https://smart.kkisitb2.id/simpanan-sukarela?k={{1}}` dengan token sebagai sufiks). Selain itu pesan `cta_url` dari `secureMessageBody`.
3. Mencatat pengiriman ke `pss_delivery` (`recordLinkDelivery`).
4. Bila kirim gagal, **mencabut link itu lagi**, sehingga tidak ada token aktif yang tidak terkirim.

| Bagian | Isi |
|---|---|
| Syarat | `PSS_PRODUCTION=1`, `PSS_OPERATOR_AUTH=CONSOLE`, dan policy operator yang memberi user itu `ISSUE_LINK`, persis seperti layar *Link pengajuan simpanan*. Diperiksa ulang setiap request (`secure-link-blast.ts`). Tidak terpenuhi → opsi nonaktif dengan alasannya. |
| Dilewati per anggota | Alasan dari service: `PENDING_CONFLICT` (pengajuan belum diputuskan), `ASSISTED_REQUIRED`, `MEMBER_INACTIVE`, `MEMBER_UNAVAILABLE`, `CONTACT_PHONE_MISSING` (nomor WhatsApp kosong atau tidak valid). Aturan validasi nomor dan pencegahan pengiriman ganda 24 jam tetap berlaku. |
| Berhenti | `ACTIVATION_BLOCKED` (intake OFF) atau service secure link tidak dapat dihubungi → run berhenti (`halted`). |
| Audit | `kosipa.wajib_link.sent/failed/skipped` dengan `link: secure`; di sisi secure link: `LINK_ISSUED` (actor `console:<userId>`), `pss_delivery`, pencabutan. Tanpa token, nama, atau nomor. |
| Template | `kkisi_link_pribadi_simpanan_wajib` (Utility, id): header "Link Pengajuan Simpanan Wajib"; body sapaan {{1}}, ajakan membuka tautan pribadi, petunjuk OTP WhatsApp, "Tautan berlaku hingga {{2}} WIB"; footer "Koperasi KKISI Tambun 2"; tombol URL "Buka Tautan Pribadi". |

Uji 11 Des 2026 (dengan persetujuan owner): link contoh untuk anggota 3129 dibuat lewat service yang sama, dikirim ke nomor uji lewat Meta, diterima, lalu dicabut.

## Catatan awal WhatsApp Cloud API sebelum implementasi broadcast

Daftar persiapan awal berikut bersifat historis. Lihat bagian pengiriman otomatis di atas untuk implementasi saat ini.
1. **WhatsApp Business Account (WABA)** atas nama koperasi, dengan **verifikasi bisnis Meta disetujui**.
2. **Nomor pengirim** terdaftar di Cloud API (Phone Number ID).
3. **Template pesan disetujui** (kategori Utility untuk link; teks tanpa data pribadi, tombol URL ke `/simpanan-wajib`).
4. **Access token permanen** System User dengan `whatsapp_business_messaging` (+ `whatsapp_business_management` untuk mengelola template), disimpan hanya di env server.
5. Batas kuota percakapan (tier) dan kebijakan opt-in anggota.

Catatan: secure link tanpa login (dok. 22) memakai jalur Cloud API terpisah dan tetap mengikuti dokumen itu.

## Tes

`packages/domain/tests/kosipa-wajib-link.test.mjs` (origin, normalisasi 08xx/+62/62, nomor invalid/kosong, pesan & wa.me encoding, seleksi, antrian, CSV), `packages/application/tests/kosipa-wajib-link.test.mjs` (izin, guard ekspor, audit tanpa nomor), `apps/web/tests/kosipa-wajib-link.test.mjs` (menu, kasir, halaman, API), persona matrix + `staging-rbac-uat-matrix.md`, dan `apps/web/tests/kosipa-wajib-link-browser.mjs` (stack FA :3230; seleksi di 375/1440, antrian, tanpa overflow 375/768/1440).

## Provider Octopush WA — hanya link pribadi

`KOSIPA_WA_BLAST_PROVIDER=octopush` (`apps/web/src/infrastructure/console/octopush-whatsapp-blast.ts`) mengirim link pribadi lewat Octopush WA, gateway WhatsApp milik sendiri, memakai konten **Pengajuan Kenaikan Simpanan Wajib v1** (kategori Layanan). **Link bersama tidak tersedia** pada provider ini: pilihannya nonaktif di konsol dan permintaannya ditolak server. OTP diatur terpisah lewat `PSS_WA_PROVIDER`; lihat bagian OTP di bawah.

| Env (server saja) | Isi |
|---|---|
| `KOSIPA_WA_BLAST_ENABLED=true`, `KOSIPA_WA_BLAST_PROVIDER=octopush` | Memilih provider |
| `OWA_URL` | Alamat Octopush WA, tanpa path. HTTPS; `http` hanya untuk `localhost` / `127.0.0.1` |
| `OWA_API_KEY` | `owa_…`, akses **Mengirim pesan** dan **Menyimpan kontak dan persetujuan** |
| `OWA_SENDER_ID` | UUID pengirim (`GET /api/v1/sessions`) |
| `OWA_CONTENT_ID` | UUID konten yang disetujui. Versi baru menghasilkan ID baru |

Env yang hilang atau salah format membuat blast tidak tersedia; tidak ada peralihan diam-diam ke provider lain. `KOSIPA_WA_BLAST_USER_IDS` dan, di luar produksi, `KOSIPA_WA_BLAST_TEST_RECIPIENTS` tetap berlaku.

**Variabel.** {{1}} nama anggota, {{2}} batas berlaku link tanpa "WIB" (`wibDateTimeLabel`; konten sudah menulis WIB), {{3}} URL link pribadi lengkap (maksimal 512 karakter).

**Persetujuan.** Aplikasi **tidak pernah mencatat** persetujuan. Anggota harus sudah punya persetujuan kategori Layanan (`service`) di Octopush WA, berlaku untuk semua pengirim (tanpa `sender_id`), berdasarkan bukti yang benar-benar ada. Tanpa itu anggota dilewati **sebelum** link diterbitkan, sehingga link lamanya tidak dicabut. Setiap anggota yang diproses disimpan sebagai kontak di Octopush WA (nama, nomor, tag `anggota`), termasuk yang kemudian dilewati.

**Antre, bukan terkirim.** Octopush WA menjawab `202`: pesan baru masuk antrean. Konsol menampilkan "Antre", `pss_delivery.status` dan audit mencatat `QUEUED` (`kosipa.wajib_link.queued`), dan anggota itu dilewati bila diblast lagi selama link pribadinya masih berlaku (7 hari), kecuali petugas mencentang kirim ulang. Status ini **tidak diperbarui otomatis**; cek riwayat pesan di Octopush WA. Konsekuensinya:
- Batas pengirim (bawaan 10 per menit, 500 per 24 jam) berlaku. Pesan yang masih antre setelah 24 jam dibatalkan, sedangkan link-nya tetap aktif sampai kedaluwarsa. Kirim bertahap sesuai batas harian.
- Pesan yang gagal setelah diantrekan juga tidak mencabut link.
- Bila jawaban Octopush hilang (timeout atau 5xx), permintaan diulang sekali dengan `Idempotency-Key` yang sama. Bila tetap tidak ada jawaban, link dicabut; pesan yang ternyata sudah masuk antrean akan berisi link yang tidak berlaku.

**Kesalahan.** `CONSENT_REQUIRED` dan `RECIPIENT_SUPPRESSED` hanya melewati anggota itu. Key, pengirim belum `READY`, konten belum disetujui, batas permintaan, atau gangguan menghentikan blast. Pratinjau konsol hanya menampilkan ketiga nilai yang diisikan, karena teks konten tidak tersedia lewat API.

**OTP dan link per anggota.** `PSS_WA_PROVIDER=octopush` + `PSS_OTP_CHANNEL=WHATSAPP` mengirim OTP di `/simpanan-sukarela` dan link dari layar "Link pengajuan simpanan" lewat Octopush WA (`apps/web/src/infrastructure/public-savings/production/octopush.ts`). Butuh keempat `OWA_*` di atas dan `OWA_OTP_CONTENT_ID` (konten **OTP Pengajuan Kenaikan Simpanan Wajib v1**: {{1}} nama, {{2}} kode, {{3}} jam kedaluwarsa tanpa "WIB"). Isian yang salah menolak seluruh konfigurasi; tidak ada peralihan ke Meta atau email.
- OTP dikirim dengan `expires_in_seconds` sesuai sisa umur kode, sehingga didahulukan dari link yang masih antre dan dibatalkan bila kodenya sudah mati. **Octopush WA harus versi yang mengenal kolom ini**; versi lama menolak permintaan.
- OTP memakai batas harian pengirim yang sama. Setiap anggota butuh link dan minimal satu OTP: pada batas 1.000 per 24 jam, server membatasi **500 link per 24 jam** untuk semua petugas bersama (`BLAST_DAILY_LINK_MAX`, dihitung dari audit `kosipa.wajib_link.queued`). Bila hitungannya tidak terbaca, tidak ada yang dikirim. Link dari layar "Link pengajuan simpanan" tidak ikut dihitung.

**Satu jalur kirim.** Selama Octopush WA aktif, halaman ini tidak menampilkan antrian `wa.me`, tombol kirim per baris, dan kolom teks link bersama. Link umum tetap bisa disalin.
- Anggota tanpa persetujuan Layanan, atau yang meminta berhenti, ditolak **sebelum** link dibuat, juga untuk link yang disalin manual, karena OTP-nya tidak akan bisa dikirim.

Tes: `apps/web/tests/kosipa-wajib-blast-octopush.test.mjs`, `apps/web/tests/pss-octopush.test.mjs` (gateway tiruan). Kontrak API: dokumentasi integrasi di repo Octopush WA (`docs/integrasi/simpanan-wajib.md`).
