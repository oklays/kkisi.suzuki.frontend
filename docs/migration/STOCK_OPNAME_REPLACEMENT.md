# Stock Opname Next.js: pengganti alur legacy

Status (2026-11-30): diimplementasi di branch `feat/stock-opname-replacement`, **belum dirilis**. Semua flag production yang dibutuhkan (`INVENTORY_WRITES_ENABLED=1`, `DATABASE_URL_INVENTORY_WRITE` dengan user `nxinv`, `ALLOW_PRODUCTION_DB_WRITE=true`) sudah menyala di `smart.kkisitb2.id`. Perubahan ini **tidak memerlukan DDL, tabel baru, atau grant baru**: hanya SELECT/INSERT/UPDATE/DELETE pada tabel yang sudah dipakai `nxinv`.

## Apa yang berubah

| Area | Sebelumnya | Sekarang |
|---|---|---|
| Ukuran dokumen | Tulis maks. 500 baris (103 dari 138 dokumen production lebih besar, terbesar 1.681) | Maks. **5.000** baris untuk baca dan tulis |
| Biaya per scan | Setiap simpan mengunci dan membaca seluruh baris dokumen | Hanya baris dan produk yang dihitung; biaya tidak naik dengan ukuran dokumen |
| Approve / batal | Satu UPDATE + satu INSERT per produk | Batch 200 produk per statement (1.700 baris = sekitar 20 statement, bukan 3.400) |
| Persetujuan | Hanya pembuat draft | Pembuat **atau supervisor** (role 1 s/d 3: Administrator, Admin Koperasi, Kepala Toko) |
| Scan | Pilih produk dari daftar | Barcode + Enter membuka kolom jumlah dengan fokus; setelah simpan fokus kembali ke kolom scan |
| Cara menghitung | Mengganti jumlah | **Ganti jumlah** atau **Tambah ke hitungan** (perilaku scanner legacy: `qty_old + qty`) |
| Hasil hitung massal | Tidak ada | Impor CSV (`barcode, jumlah, catatan`), validasi penuh sebelum menulis |
| Laporan | Tidak ada | Ekspor CSV selisih untuk dokumen apa pun (aman dari formula spreadsheet), saring baris di dokumen |

## Aturan supervisor

- Menyetujui draft orang lain: boleh untuk role_id 1 s/d 3 (`canSuperviseInventory`, `INVENTORY_SUPERVISOR_MAX_ROLE_ID = 3`). Role 4 (Kasir Toko) tetap hanya boleh menyetujui draft sendiri. Flag dihitung di server dari role sesi, tidak pernah dari body request.
- Mengubah hitungan, mengimpor, dan membatalkan tetap hanya oleh pembuat draft.
- Tabel `db_inventory_so` tidak punya kolom penyetuju. Jejaknya ditambahkan ke `doc_remarks`: `[Disetujui oleh <username> (supervisor) pada <waktu WIB>]`, hanya bila penyetuju berbeda dari pembuat.
- Supervisor tetap harus memiliki izin `inventory_so`. Izin, status user, dan cabang diperiksa ulang di dalam transaksi seperti sebelumnya. Di salinan lokal, role 3 (Kepala Toko) dan role 4 (Kasir Toko) memegang set izin yang sama (ANO-R01), jadi pembeda supervisor hanyalah role_id.

## Impor CSV

- Format: `barcode, jumlah fisik, catatan (opsional)`. Pemisah koma, titik koma, atau tab; baris judul boleh ada (dikenali bila kolom jumlah berisi kata tanpa angka).
- Barcode dicocokkan dengan `db_items.custom_barcode` cabang aktif. Dua tahap: pratinjau (`dryRun`, tidak menulis) lalu simpan. Jika ada **satu** baris bermasalah (barcode tidak dikenal/ganda/ambigu, produk nonaktif atau terkunci dokumen lain, stok berubah, jumlah tidak valid, lebih dari 5.000 baris) **tidak ada yang ditulis**; UI menampilkan nomor baris dan alasannya.
- Baris yang sudah ada di dokumen diperbarui; catatan lama dipertahankan bila catatan di file kosong.
- Endpoint: `POST /api/inventory/stock-opnames/import` (anggaran 900 KB; aksi tunggal tetap 6 KB). Sesi, CSRF, dan izin `inventory_so` diperiksa seperti endpoint lain.

## Yang sengaja tidak dibuat

- **Pengisian otomatis semua barang.** Di legacy hanya barang yang di-scan masuk ke dokumen (`qty_actual` awal 0). Mengisi seluruh barang dengan 0 akan mengosongkan stok barang yang belum dihitung saat approve. Kebutuhan hitung massal dipenuhi lewat impor CSV, yang hanya memuat barang yang benar-benar dihitung.
- **Dokumen legacy tetap hanya baca** (`managed = false`, nomor tidak berawalan `NXT-SO-`). Barang di draft legacy yang masih terbuka tetap terkunci (`status_so = 1`) dan tidak bisa dihitung di Next.js sampai draft itu disetujui atau dihapus di aplikasi legacy. Saat cutover, selesaikan semua draft legacy lebih dulu.
- **Pembatalan oleh supervisor.** Belum diminta; draft yang ditinggalkan pembuatnya masih menahan kunci barang sampai pembuatnya membatalkan.
- **Handheld/scanner Gudang** (`Api_c::respon_new_so`) belum punya pengganti.
- Rumus stok legacy (`Pos_model::update_items_quantity`, menghitung ulang stok dari penjualan saat scan) tidak ditiru. Next.js memakai `db_items.stock` seperti pada versi sebelumnya dan menolak approve bila stok berubah sejak dihitung.

## Verifikasi (DB MariaDB 11.4 sekali pakai, data sintetis)

- `tests/inventory-db.test.mjs`: 13/13, termasuk supervisor vs kasir, mode tambah, impor atomik, dan satu dokumen **1.700 baris** (impor, hitung, approve, batal).
- Unit, HTTP, dan UI-state: `inventory-repository`, `inventory-http`, `inventory-ui-state`, domain, dan application lulus. Seluruh workspace: 0 gagal.
- Browser: `tests/inventory-browser.mjs` 8/8 dan `tests/inventory-scan-import-browser.mjs` 5/5 (scan + Enter, mode tambah, impor CSV dengan baris salah, ekspor, supervisor, 375 dan 768 px).
- Belum diuji: beban pada production nyata (latensi SSH tunnel sekitar 24 ms), pemindai fisik, dan oleh pengguna asli. Rencana rilis mengikuti [GENESIS_DEV_DEPLOYMENT.md](GENESIS_DEV_DEPLOYMENT.md); sebelum dibuka ke semua cabang, uji satu opname riil di satu cabang dan bandingkan dengan hasil legacy.

## Menjalankan tes

```sh
# DB sekali pakai: 127.0.0.1:3310, database kkisi_pos_staging, schema dari tests/fixtures/{pos,inventory}-schema.sql
INVENTORY_DB_TEST=1 node --experimental-strip-types --test tests/inventory-db.test.mjs
node --experimental-strip-types tests/inventory-browser-seed.mjs   # lalu jalankan app build di :3126 (lihat POS_INVENTORY_ENHANCEMENT_IMPLEMENTATION.md)
node --experimental-strip-types tests/inventory-scan-import-browser.mjs
```
