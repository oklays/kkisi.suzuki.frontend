# Audit sumber KOSIPA Legacy

Jalur operator berasal dari `legacy/kosipa/application/modules/mobile`. Sumber utama [controller](../../../../legacy/kosipa/application/modules/mobile/controllers/pinjaman_mobile_c.php), [model](../../../../legacy/kosipa/application/modules/mobile/models/pinjaman_mobile_m.php), [view detail](../../../../legacy/kosipa/application/modules/mobile/views/pinjaman_mobile_detail_v.php), dan [JavaScript](../../../../legacy/kosipa/application/modules/mobile/views/js/pinjaman_add_mobile_js.php). [Audit pengajuan anggota terdahulu](../kosipa-pengajuan-anggota-enhancement/01-legacy-audit.md) melengkapi endpoint Flutter, pencairan, payroll, dan keputusan produk.

| Field | Sumber dan perilaku legacy | Perilaku detail native |
|---|---|---|
| Doc. No, tanggal | `a.doc_no`, `a.doc_date`, read-only. `ajax_add` mengubah `doc_date` permohonan saat POSTING. | ID row untuk URL. Tanggal dan nomor asli ditampilkan sebagaimana tersimpan. |
| NIK, nama, bagian | `a.nik_kar`, `a.nama`, `a.bagian`; NIK/nama read-only. Bagian dapat diubah pada formulir dan diteruskan ke loan header. | NIK mengikuti akses PII. Bagian pengajuan ditampilkan apa adanya. |
| Gaji | `b.gaji` dari master. Gaji editable, dipakai sebagai pembanding, dan dalam `ajax_add` ditulis ke `m_anggota` lewat konversi NIK numerik. | Gaji master dan snapshot pengajuan read-only dengan izin Payroll. Tidak mengubah master. |
| Jenis, pembiayaan, metode | Jenis dari `a.jenis_pinjaman`; pembiayaan dan metode dari master produk, read-only. Semua produk selain `PINJAMAN REGULAR` dipetakan oleh `ajax_add` ke header KASBON. | Jenis, pembiayaan, metode ditampilkan. Master ganda yang tak dapat dipastikan membuat simulasi tidak tersedia. |
| Jasa, admin, asuransi | Default `c.biaya_bunga`, `c.biaya_admin`, `c.biaya_asuransi`; dapat diketik di PHP. Simulasi hanya menerima jasa. Biaya persisted dihitung lagi pada jalur tertentu. | Nilai master read-only. Biaya berdasarkan persentase pokok ditampilkan sebagai estimasi terpisah. |
| Pokok, tenor, tanggal tempo | `a.total_pinjaman`, `a.lama_angsuran` editable. `c.tgl_tempo` read-only. | Pokok/tenor dapat disimulasikan dengan grant dan master aktif. Tempo tampil sebagai hari, tanggal tersedia setelah awal potongan diketahui. |
| Angsuran | Hasil kalkulasi `metode_flat` atau `metode_anuitas`. Legacy dapat meneruskan hasil dari browser ke `ajax_add`. | Dihitung di server dengan aritmetika sen. |
| Rollover | Form menampilkan pilihan dan handler AJAX untuk rollover. Handler pendukung tidak ditemukan di controller ini. `ajax_add` menyimpan `NO` dan nilai rollover nol. | Nilai tercatat pada dokumen hasil jika tersedia. Simulasi pengajuan tidak memperhitungkan rollover. |
| Metode pencairan, keterangan | `a.jenis_pencairan` read-only, `a.doc_remarks` editable dan dikirim ke header. | Nilai awal dan metode pada dokumen hasil ditampilkan terpisah. Pencairan berjalan di editor pinjaman. |
| Lampiran | `ajax_detail_dok` membaca `trans_dokumen`. `ajax_add_doc` dan jalur upload/rollover tertentu tampak di JS tetapi tidak ditemukan pada controller mobile. Permohonan memiliki field foto/tanda tangan sendiri. | Jenis lampiran yang tercatat pada row ditampilkan. Berkas dan tindakan lampiran legacy belum dipindahkan. |

## Anomali dan batas bukti

- Metode anuitas legacy membagi nol untuk jasa 0%. Simulasi native memperlakukannya sebagai cicilan pokok tanpa jasa.
- `get_pinjaman_aktif` melakukan `GROUP BY` setelah join jadwal masa depan dan dapat memilih baris jadwal yang berbeda tanpa urutan. Agregat header bulanan diulang di setiap hasil. Header aktif tanpa jadwal mendatang hilang dari tabel, termasuk kewajiban dengan pokok nol.
- `ajax_add` mempercayai input browser, menulis gaji dan status sebelum memastikan header dibuat, dan membuat jadwal di beberapa operasi SQL. Jalur Flat memanggil view Flat lalu mencoba memperbarui dari view Anuitas. Jalur Anuitas memanggil `get_nilai_field` yang tidak ditemukan di model mobile. Legacy menandai sejumlah jadwal dengan tanggal lampau sebagai `Bayar` lewat kalkulasi tanggal. [Controller, konfirmasi dan jadwal](../../../../legacy/kosipa/application/modules/mobile/controllers/pinjaman_mobile_c.php#L284).
- `SHOW CREATE VIEW` lokal untuk `v_trans_pinjaman_flat` dan `v_trans_pinjaman_anuitas` mengembalikan stub `SELECT NULL AS …`. Rumus simpanan final, biaya, nilai pencairan, dan efek payroll belum dapat direkonsiliasi dari kedua view. [Daftar bukti skema](../../../migration/sql/legacy-schema-objects-readonly.sql).
