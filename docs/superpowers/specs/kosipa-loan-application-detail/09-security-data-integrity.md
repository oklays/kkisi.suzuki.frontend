# Otorisasi dan integritas

| Cakupan | Kontrol |
|---|---|
| Lihat permohonan / kewajiban aktif / simulasi asal | Sesi console, `canSwitchBranch`, `kosipa.member.view`, `kosipa.loan.view`. Peran lokal cabang ditolak karena permohonan tidak memiliki pemetaan owner cabang yang otoritatif. |
| Gaji dan perbandingan potongan | `kosipa.payroll.view`, diberlakukan sebelum query menampilkan nilai gaji. |
| NIK lengkap | `kosipa.member.pii`. Jika tidak tersedia, NIK tampil tersamar. |
| Ubah draft simulasi | `kosipa.request.decide` dengan identitas KOSIPA, status `OPEN`, master aktif, dan tanpa dokumen loan. JSON body terbatas, validasi CSRF/Origin dan kalkulasi server. |
| Proses Pengajuan | Akses permohonan yang sama, status OPEN, referensi unik, dokumen hasil belum ada, menu mobile legacy aktif, dan akses Posting dari grup akun KOSIPA tertaut. URL dibentuk di server. Halaman legacy memakai sesi dan izin tersendiri. |
| Penolakan | Izin keputusan, status dan ownership request, konfirmasi fence legacy, lock, expected version, idempotency dan ledger. |
| Cetak | Endpoint kartu pinjaman terotorisasi dengan `kosipa.report.export`; hanya untuk referensi dokumen yang sudah tercatat. |

Fence memeriksa akses menu lama dalam transaksi. Cutover tetap memerlukan penghentian jalur tulis dan penyelesaian permintaan legacy yang sudah melewati pengecekan menu. Audit aplikasi mengandalkan stamp row dan ledger; riwayat keputusan lengkap yang tidak tercatat di row belum diekspos ke UI. [RBAC dan transaksi penolakan](../../../../apps/web/src/infrastructure/db/kosipa-unit-of-work.ts), [konfigurasi fence](../../../../apps/web/src/infrastructure/console/kosipa-ownership.ts).
