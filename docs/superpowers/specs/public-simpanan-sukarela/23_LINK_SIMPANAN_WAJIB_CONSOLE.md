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
