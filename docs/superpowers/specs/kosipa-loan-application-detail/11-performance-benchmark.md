# Benchmark MariaDB lokal

`bench-read.sql` berjalan di container lokal `kkisi-staging` menggunakan salinan tabel sementara pada satu sesi. Dataset berisi 4.848 permohonan dan 1.198.697 baris jadwal. Sampel dipilih dari anggota dengan 39 header aktif. Indexes dibuat hanya pada salinan saat pengukuran. Nilai waktu adalah `ANALYZE FORMAT=JSON` dari MariaDB, dalam ms.

| Query | Akses awal → indeks | Baris aktual awal → indeks | Waktu awal → indeks |
|---|---|---:|---:|
| Lookup dokumen permohonan | ALL → ref | 4.848 → 1 | 0,768 → 0,430 |
| Cek referensi dokumen loan | ALL → ref | 31.829 → 1 | Tidak tersedia pada query block luar |
| Header aktif | ALL → ref | 32.631 → 39 | 9,577 → 0,915 |
| Agregat jadwal aktif, lima kali per tahap | ALL → range | 1.198.697 → 60.661 | median 319,496 → 55,068 |

Cara mereproduksi dengan kredensial root yang sudah berada di container lokal:

```sh
docker exec -i kkisi-staging sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb -uroot -N --batch kkisi_staging' < docs/superpowers/specs/kosipa-loan-application-detail/bench-read.sql
```

Pengukuran query ini tidak menjamin p95 endpoint. Approval dan konversi belum tersedia dalam pengujian. [SQL benchmark](bench-read.sql), [usulan indeks](indexes.review.sql).

## Jalur repository dengan data staging

Dua puluh permohonan terbaru yang mempunyai kewajiban aktif diukur pada salinan skema staging lokal. Kueri detail dan fence dijalankan berbarengan seperti pada halaman. Salinan dibuang setelah pengukuran. Semua 20 hasil, termasuk status, nilai dan urutan, identik sebelum dan sesudah indeks.

| Kondisi salinan staging | p50 | p95 | Pernyataan SQL per review |
|---|---:|---:|---:|
| Indeks asli | 246,74 ms | 474,31 ms | 13 |
| Empat indeks review | 7,33 ms | 9,34 ms | 13 |

Jumlah pernyataan memasukkan kontrol transaksi dan pemeriksaan fence. Angka ini tidak mencakup HTTP, autentikasi, serialisasi, atau render. Keempat indeks harus ada di target untuk mengharapkan rencana ini. [Skrip benchmark repository](bench-review.mjs).
