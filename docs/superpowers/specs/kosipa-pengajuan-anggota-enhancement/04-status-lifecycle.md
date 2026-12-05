# Siklus status Pengajuan Anggota

## Pinjaman

Satu `doc_no` dapat mengikat request ke dokumen loan setelah konversi. `POSTING` pada request saja belum cukup untuk membuktikan loan terbentuk, sebab endpoint status legacy dan conversion gagal parsial juga dapat menghasilkan nilai tersebut.

| Entitas | Nilai | Label operator/anggota | Aksi dan efek |
|---|---|---|---|
| Request | `OPEN` | Menunggu | Intake PWA atau legacy. Operasi legacy Konfirmasi mengarah ke konversi. Command native reject menuntut izin `kosipa.request.decide`, versi terbaru, alasan dan satu request tanpa loan. |
| Request | `POSTING` | Sedang diproses | Konversi normal membuat header loan POSTING dan menyalin nomor. Jalur status-only legacy juga bisa menghasilkan POSTING. Periksa header loan terkait sebelum menawarkan aksi. |
| Request | `APPROVED` | Disetujui | Sinkronisasi keputusan atas header loan mobile. Pencairan masih mengikuti `status_pencairan`. Legacy menawarkan formulir/kartu bila dokumen terbentuk. |
| Request | `REJECTED` | Ditolak | Native menghentikan transisi request dan menyimpan alasan. Penolakan pada header loan mobile dapat menghasilkan nilai ini melalui sinkronisasi. |
| Loan header | `OPEN` | Menunggu | FA-04 mengizinkan post, approve atau reject setelah validasi. Origination manual legacy perlu diperiksa terhadap default schema ketika `doc_status` tidak dikirim. |
| Loan header | `POSTING` | Sedang diproses | Legacy mobile membuat loan pada status ini. Native FA-04 bisa post dari OPEN atas izin `kosipa.loan.prepare`. Checker berizin `kosipa.loan.approve` dapat approve/reject jika seluruh guard lulus. |
| Loan header | `APPROVED` / `REJECTED` | Disetujui / Ditolak | Terminal pada decision native. Tidak ada reset, delete, atau approve ulang di command ini. Pencairan dan pelunasan berjalan pada atribut sendiri. |
| Pencairan | `status_pencairan = OPEN` / `APPROVED` | Menunggu pencairan / tercatat cair | Intake PWA menginisialisasi OPEN. Editor legacy produk mencatat pencairan dan menyinkronkan tanggal/status request mobile. Status tersebut sendiri belum membuktikan transfer rekening. |
| Pinjaman dan detail | `status_bayar = BELUM LUNAS/LUNAS`; `status_cicilan = Belum Bayar/Bayar` | Berjalan / Lunas; Belum Bayar / Bayar | Keputusan atas dokumen native tidak mengubah kolom ini. Legacy dapat membuat pola historis yang perlu direkonsiliasi karena tanggal lampau dianggap Bayar. |

### Transisi yang perlu dipisahkan

```mermaid
flowchart TD
  A["Request OPEN"] -->|"Tolak request yang belum terkonversi"| R["Request REJECTED"]
  A -->|"Konfirmasi dan origination legacy"| P["Request POSTING + loan POSTING"]
  P -->|"Keputusan atas loan yang sudah ada"| Y["Loan APPROVED + request APPROVED"]
  P -->|"Penolakan atas loan yang sudah ada"| N["Loan REJECTED + request REJECTED"]
  Y -->|"Proses pencairan terpisah"| D["Status pencairan APPROVED"]
```

- Untuk tampilan baseline KOSIPA, status disalin dari kolom `doc_status`. `ALL` adalah filter, bukan nilai data. Nilai asing dan kosong perlu ditandai agar tidak disatukan ke status keputusan yang sah. Bukti tidak menetapkan status bisnis CANCELLED, CONVERTED, atau DISBURSED di `doc_status`.
- PWA menampilkan histori permohonan berdasarkan `nik_kar` sesi dan status yang terbaca. Loan aktif pada PWA membutuhkan `doc_status = APPROVED`, `status_pencairan = APPROVED`, serta pinjaman belum lunas. Flutter menerima label status dari Laravel dan membedakan kondisi menunggu persetujuan serta menunggu pencairan.
- Override status arbitrer di `ajax_posting`, penghapusan fisik `ajax_delete`, dan kemungkinan pengeditan header status terminal di legacy adalah anomali/aksi teknis. Jalur ini tidak memenuhi spesifikasi koreksi atau reopen. Perbaikan historis memerlukan transaksi dan pencatatan sendiri.
- Untuk penolakan request loan native, berlakunya flag bergantung kepemilikan, izin, writer, dan fence ketat delapan controller legacy. Fence diperiksa dalam transaksi sebelum request dikunci. Aksi yang terlihat di browser tidak menggantikan pemeriksaan versi dan status di server.

Sumber transisi adalah [controller mobile dan konfirmasi](../../../../legacy/kosipa/application/modules/mobile/controllers/pinjaman_mobile_c.php#L284), [status-only legacy](../../../../legacy/kosipa/application/modules/mobile/controllers/pinjaman_mobile_c.php#L745), [decision Regular](../../../../legacy/kosipa/application/modules/pinjaman/controllers/pinjaman_reguler_c.php#L1259), [state machine FA-04](../../../../packages/domain/src/kosipa/loan-decision.ts#L30), [state machine penolakan request](../../../../packages/domain/src/kosipa/member-request.ts#L234) dan [aturan loan aktif PWA](../../../../apps/mobile_kkisi/src/features/loans/services/loans.ts#L11).

## Perubahan Potongan Simpanan

| Status awal | Status akhir | Jalur dan guard | Side effect |
|---|---|---|---|
| Belum ada pengajuan | `OPEN` | Flutter/Laravel, PWA member intake atau secure link. Native intake memeriksa sesi/identitas yang ditandatangani, format, dan kelayakan. Untuk secure link, consent dan kepemilikan kontak diperiksa sebelum submit. | Insert header dengan fakta permohonan. Payroll dan konfigurasi potongan tetap pada nilai sebelum keputusan. |
| `OPEN` | `APPROVED` | Primary CI2 menampilkan tombol Approved yang langsung mengirim APPROVED. Native memerlukan permission, ownership, fence sesuai target dan kondisi transisi, lalu menguji ulang sumber DB. | Header menjadi APPROVED setelah perubahan `m_simpanan_aktif` dan mirror `m_anggota`. Native menambah timestamp, identitas dan ledger. Status ini tidak membuktikan payroll sudah berjalan. |
| `OPEN` | `REJECTED` | Primary CI2 dan varian Simpanan memiliki jalur reject. Native memerlukan permission, ownership, versi, key dan alasan 5–200 karakter. | Header berubah; native menyimpan alasan di ledger. Konfigurasi master dan payroll tidak ditulis oleh penolakan. |
| `OPEN` | `POSTING` | Varian `simpanan/pengajuan_mobile_c` menampilkan tombol Posting yang mengirim status POSTING. Native FA-05 tidak menawarkan aksi ini. | Header saja. |
| `POSTING` | `APPROVED` | Variasi Simpanan menyediakan aksi Approved. Primary list mengenali POSTING tetapi view memakai id `btnPosting` untuk Approved dari OPEN dan script mencoba menampilkan `btnApproved` pada kondisi lain tanpa elemen yang aktif. Native menolak status awal POSTING. | Hasil update varian alternatif berbeda dari primary dan perlu bukti sebelum migrasi pengguna jalur ini. |
| `APPROVED`, `REJECTED`, NULL atau status asing | Riwayat saja pada native | Domain native membatasi approve/reject ke OPEN. CI2 menerima status dari request tanpa matriks server dan mempunyai `ajax_delete` yang berbeda di tiap varian. | Status asing tidak boleh diterjemahkan otomatis menjadi REJECTED. Koreksi setelah keputusan membutuhkan proses rekonsiliasi dan aturan otorisasi tersendiri. |

Sumber [view primary](../../../../legacy/kosipa/application/modules/mobile/views/pengajuan_mobile_detail_v.php#L237), [script tampak tombol primary](../../../../legacy/kosipa/application/modules/mobile/views/js/pengajuan_mobile_detail_js.php#L60), [handler primary](../../../../legacy/kosipa/application/modules/mobile/controllers/pengajuan_mobile_c.php#L193), [view alternatif](../../../../legacy/kosipa/application/modules/simpanan/views/pengajuan_mobile_detail_v.php#L190), [handler alternatif](../../../../legacy/kosipa/application/modules/simpanan/controllers/pengajuan_mobile_c.php#L174), dan [domain native](../../../../packages/domain/src/kosipa/member-request.ts#L270).

Lifecycle token secure link `ACTIVE`, `REVOKED`, `CONSUMED` dan status bukti PDF `PENDING` atau `READY` tidak menentukan status pengajuan. Untuk produksi, baca `trans_simpanan_pengajuan.doc_status` dengan referensi yang tersimpan di bukti. Untuk pengajuan legacy `PSS…`, lifecycle sementara tetap memakai adapter CP2. PWA membaca status dari header yang sama; uji setelah fetch ulang pada PWA dan operator secure link. [Service produksi](../../../../apps/web/src/infrastructure/public-savings/production/service.ts#L269), [status secure link](../../../../apps/web/src/infrastructure/public-savings/production/service.ts#L381), [transisi CP2](../../../../integration/public-savings/migrations/001_public_savings.sql#L107), dan [pembaca PWA](../../../../apps/mobile_kkisi/src/server/kosipa/member.reader.ts#L83).
