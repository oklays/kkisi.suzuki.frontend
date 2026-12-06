# Mesin simulasi

`loanSchedule` memakai sen bulat dan BigInt untuk faktor bunga. Flat menghitung jasa bulanan dari pokok awal. Anuitas memakai angsuran tetap atas saldo berjalan dan menangani bunga 0%. Sisa pembulatan pokok diselesaikan pada angsuran terakhir agar total pokok cocok, setiap baris dapat direkonsiliasi, dan saldo akhir nol. [Mesin jadwal](../../../../packages/domain/src/kosipa/loan-schedule.ts), [kebijakan review](../../../../packages/domain/src/kosipa/loan-application-review.ts).

Fixture Flat Rp1.000.000 selama empat bulan pada 1% menghasilkan pokok Rp250.000, jasa Rp10.000 dan angsuran Rp260.000 per bulan. Total pokok Rp1.000.000, total jasa Rp40.000, total angsuran Rp1.040.000. Fixture payroll dengan gaji Rp8.427.890 serta angsuran berjalan Rp3.607.266 menghasilkan proyeksi Rp3.867.266 dan acuan Rp5.899.523. [Uji rekonsiliasi](../../../../packages/domain/tests/kosipa-loan-application-review.test.mjs).

Biaya admin/asuransi dihitung atas persentase pokok dan dibulatkan ke Rupiah. Keduanya terpisah dari angsuran. Pencairan bersih membutuhkan aturan dan data yang belum tersedia. Jadwal simulasi berisi urutan bulan. Tanggal kalender membutuhkan periode potongan pertama yang tercatat.

Simulasi awal dikirim bersama data halaman. Hanya perubahan manual dan reset mengirim POST ke endpoint simulasi read-only. Body berisi nominal dan tenor. Sumber permohonan, gaji, master dan kewajiban dibaca ulang dalam snapshot transaksi baca. Hasil request terdahulu diabaikan setelah input berubah. Simulasi nominal asal pada pengajuan yang sudah dikonversi tetap tersedia jika master dapat dipastikan. Halaman memakai kartu kewajiban berjalan untuk dokumen tersebut agar angsurannya tidak ditambahkan dua kali.
