// Fictitious data for the synthetic stack only. Every person, NIK, phone and amount here is invented ("ANGGOTA UJI ...").
// Months are relative to the current Jakarta business month so "bulan ini" screens always have data.
import { createConnection } from 'mysql2/promise';
import bcrypt from 'bcryptjs';

export const TEST_PASSWORD = 'Uji-Sandi#2026';
export const MEMBERS = {
  a: { userId: 101, memberId: 9001, nik: '10234', email: 'anggota.uji1@contoh.test', phone: '081200000001', pin: '2468', name: 'ANGGOTA UJI SATU' },
  b: { userId: 102, memberId: 9002, nik: '20567', email: 'anggota.uji2@contoh.test', phone: '081200000002', pin: '1357', name: 'ANGGOTA UJI DUA' },
  inactive: { userId: 103, nik: '30001', email: 'nonaktif@contoh.test', phone: '081200000003', pin: '1111' },
  deleted: { userId: 104, nik: '30002', email: 'dihapus@contoh.test', phone: '081200000004', pin: '1111' },
  noMember: { userId: 105, nik: '40001', email: 'bukan.anggota@contoh.test', phone: '081200000005', pin: '1111' },
  duplicateNik: { userId: 108, nik: '60001', email: 'duplikat@contoh.test', phone: '081200000008', pin: '1111', name: 'ANGGOTA UJI DUPLIKAT' },
  resignedAndActive: { userId: 109, memberId: 9008, nik: '60002', email: 'aktif.unik@contoh.test', phone: '081200000009', pin: '2222', name: 'ANGGOTA UJI AKTIF UNIK' },
  sharedPhone: '081299999999',
};

function months() {
  const day = new Date(Date.now() + 7 * 3600_000);
  const at = (offset) => { const d = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + offset, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, iso: (dd) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}` }; };
  return at;
}

export async function seed(_env, rootPassword, port, database) {
  const db = await createConnection({ host: '127.0.0.1', port, user: 'root', password: rootPassword, database, multipleStatements: false });
  const run = (sql, params = []) => db.query(sql, params);
  await run("SET SESSION sql_mode = ''");
  const tables = ['users', 'm_anggota', 'trans_simpanan', 'trans_simpanan_dtl', 'm_simpanan_aktif', 'trans_simpanan_pengajuan', 'trans_simpanan_penarikan', 'trans_pinjaman', 'trans_pinjaman_dtl',
    'trans_pinjaman_pengajuan', 'm_pinjaman_mobile', 'm_jenis_pinjaman', 'trans_potongan_matrix', 'trans_potongan_bulanan', 'trans_shu', 'trans_shu_dtl', 'db_sales', 'db_salesitems', 'db_salesreturn', 'db_company',
    'db_items', 'db_category', 'db_units', 'orders', 'wishlists', 'products', 'faqs', 'notifications'];
  for (const t of tables) await run(`TRUNCATE TABLE \`${t}\``);
  await run('DELETE FROM kkisi_member_auth.member_sessions');
  await run('DELETE FROM kkisi_member_auth.member_auth_throttle');
  await run('DELETE FROM kkisi_member_auth.member_pin_credentials');
  await run('DELETE FROM kkisi_member_auth.member_command_ledger');
  await run('DELETE FROM kkisi_member_auth.member_write_lease');

  const hash = (await bcrypt.hash(TEST_PASSWORD, 10)).replace(/^\$2b\$/, '$2y$');   // Laravel stores $2y$
  const M = MEMBERS;
  const user = (id, nik, email, phone, pin, active, deleted, name) => run(
    'INSERT INTO users (id, nik, ktp, name, phone, image, email, password, is_active, admin_verifikasi, pin, persetujuan, is_delete) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, nik, `KTP-UJI-${id}`, name, phone, 'def.png', email, hash, active ? 1 : 0, active ? 1 : 0, pin, 1, deleted ? 1 : null]);
  await user(M.a.userId, M.a.nik, M.a.email, M.a.phone, M.a.pin, true, false, M.a.name);
  await user(M.b.userId, M.b.nik, M.b.email, M.b.phone, M.b.pin, true, false, M.b.name);
  await user(M.inactive.userId, M.inactive.nik, M.inactive.email, M.inactive.phone, M.inactive.pin, false, false, 'ANGGOTA UJI NONAKTIF');
  await user(M.deleted.userId, M.deleted.nik, M.deleted.email, M.deleted.phone, M.deleted.pin, true, true, 'ANGGOTA UJI DIHAPUS');
  await user(M.noMember.userId, M.noMember.nik, M.noMember.email, M.noMember.phone, M.noMember.pin, true, false, 'PELANGGAN UJI');
  await user(106, '50001', 'ganda1@contoh.test', M.sharedPhone, '1111', true, false, 'ANGGOTA UJI GANDA 1');
  await user(107, '50002', 'ganda2@contoh.test', M.sharedPhone, '1111', true, false, 'ANGGOTA UJI GANDA 2');
  await user(M.duplicateNik.userId, M.duplicateNik.nik, M.duplicateNik.email, M.duplicateNik.phone, M.duplicateNik.pin, true, false, M.duplicateNik.name);
  await user(M.resignedAndActive.userId, M.resignedAndActive.nik, M.resignedAndActive.email, M.resignedAndActive.phone, M.resignedAndActive.pin, true, false, M.resignedAndActive.name);

  const member = (id, nik, name, status, limit) => run(`INSERT INTO m_anggota (id, nik_kar, nama_kar, kd_group, status_anggota, status_karyawan, divisi, dept, bagian, lokasi, no_telp, email,
      alamat_tinggal, kelurahan_tinggal, kecamatan_tinggal, kabupaten_tinggal, limit_toko, gaji_minus, limit_ppob, gaji, surat_kuasa, status_pot_wajib, tgl_daftar)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  [id, nik, name, 'ANGGOTA', status, 'TETAP', 'PRODUKSI', 'WELDING', 'WELDING LINE 2', 'TAMBUN 2', '081200000001', 'anggota.uji@contoh.test', 'JL. CONTOH UJI NO. 1', 'KELURAHAN UJI', 'KECAMATAN UJI', 'BEKASI', limit, 0, 1000000, 0, 1, 1, '2019-03-01']);
  await member(M.a.memberId, M.a.nik, M.a.name, 'AKTIVE', 5000000);
  await member(M.b.memberId, M.b.nik, M.b.name, 'AKTIVE', 3000000);
  await member(9003, M.inactive.nik, 'ANGGOTA UJI NONAKTIF', 'RESIGN', 0);
  await member(9004, M.deleted.nik, 'ANGGOTA UJI DIHAPUS', 'AKTIVE', 0);
  await member(9005, M.duplicateNik.nik, 'ANGGOTA UJI DUPLIKAT 1', 'AKTIVE', 1000000);
  await member(9006, M.duplicateNik.nik, 'ANGGOTA UJI DUPLIKAT 2', 'AKTIVE', 1000000);
  await member(9007, M.resignedAndActive.nik, 'ANGGOTA UJI LAMA RESIGN', 'RESIGN', 0);
  await member(M.resignedAndActive.memberId, M.resignedAndActive.nik, M.resignedAndActive.name, 'AKTIVE', 2000000);

  const at = months();
  // ---- savings: header per document, detail per member line
  let doc = 1;
  const saving = async (nik, type, status, kind, monthOffset, credit, debit = 0) => {
    const mo = at(monthOffset); const no = `SMP-UJI-${String(doc++).padStart(4, '0')}`;
    await run('INSERT INTO trans_simpanan (doc_no, doc_date, doc_status, jenis_simpanan, jenis_transaksi, periode_th, periode_bl, is_mobile) VALUES (?,?,?,?,?,?,?,0)', [no, mo.iso(25), status, type, kind, String(mo.y), String(mo.m).padStart(2, '0')]);
    await run('INSERT INTO trans_simpanan_dtl (doc_no, nik_kar, nama, kd_group, kredit, kredit_cash, debit, jasa_kredit, saldo, jenis_simpanan, doc_status, remark_detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [no, nik, 'ANGGOTA UJI', 'ANGGOTA', credit, 0, debit, 0, 0, type, status, kind === 'SALDO AWAL' ? 'Saldo awal' : debit ? 'Penarikan' : 'Potongan payroll']);
  };
  await saving(M.a.nik, 'SIMPANAN POKOK', 'APPROVED', 'SALDO AWAL', -12, 100000);
  await saving(M.a.nik, 'PBS', 'APPROVED', 'SALDO AWAL', -12, 250000);
  for (const off of [-4, -3, -2, -1]) { await saving(M.a.nik, 'SIMPANAN WAJIB', 'APPROVED', 'SETORAN', off, 100000); await saving(M.a.nik, 'SIMPANAN SUKARELA', 'APPROVED', 'SETORAN', off, 50000); }
  await saving(M.a.nik, 'SIMPANAN WAJIB', 'APPROVED', 'SALDO AWAL', -12, 1100000);
  await saving(M.a.nik, 'SIMPANAN SUKARELA', 'APPROVED', 'SALDO AWAL', -12, 650000);
  await saving(M.a.nik, 'SIMPANAN SUKARELA', 'OPEN', 'SETORAN', 0, 50000);
  await saving(M.b.nik, 'SIMPANAN WAJIB', 'APPROVED', 'SALDO AWAL', -12, 7770000);

  await run('INSERT INTO m_simpanan_aktif (doc_no, jenis_simpanan, nik_kar, nama_kar, kd_group, potongan_old, potongan_payroll, status, periode_start, is_mobile) VALUES ?', [[
    ['MSA-UJI-1', 'SIMPANAN WAJIB', M.a.nik, M.a.name, 'ANGGOTA', 100000, 100000, 1, at(-12).iso(1), 0],
    ['MSA-UJI-2', 'SIMPANAN SUKARELA', M.a.nik, M.a.name, 'ANGGOTA', 50000, 50000, 1, at(-12).iso(1), 0],
    ['MSA-UJI-3', 'SIMPANAN WAJIB', M.b.nik, M.b.name, 'ANGGOTA', 100000, 100000, 1, at(-12).iso(1), 0],
  ]]);
  await run('INSERT INTO trans_simpanan_pengajuan (doc_no, doc_date, doc_status, jenis_simpanan, nik_kar, potongan, status_notif, is_mobile) VALUES (?,?,?,?,?,?,0,1)',
    ['MSA-UJI-REQ', at(0).iso(5), 'OPEN', 'SIMPANAN SUKARELA', M.a.nik, 60000]);
  // ---- withdrawals: independently recorded request and ledger statuses
  const savingsType = 'SIMPANAN SUKARELA';
  const withdrawal = (reference, date, status, amount, nik = M.a.nik) => run(
    'INSERT INTO trans_simpanan_penarikan (doc_no, doc_date, doc_status, nik_kar, jenis_simpanan, total_penarikan) VALUES (?,?,?,?,?,?)',
    [reference, date, status, nik, savingsType, amount]);
  const withdrawalHeader = (reference, date, status) => run(
    "INSERT INTO trans_simpanan (doc_no, doc_date, doc_status, doc_type, jenis_simpanan, jenis_transaksi, is_mobile) VALUES (?,?,?,'DEBIT',?,'TRANSFER',1)",
    [reference, date, status, savingsType]);
  const withdrawalLine = (reference, nik, debit, type, status, cashDate = null) => run(
    'INSERT INTO trans_simpanan_dtl (doc_no, nik_kar, debit, jenis_simpanan, doc_status, tgl_cair) VALUES (?,?,?,?,?,?)',
    [reference, nik, debit, type, status, cashDate]);
  const withdrawalDebit = async (reference, date, status, debit, { nik = M.a.nik, type = savingsType, detailStatus = status, cashDate = null } = {}) => {
    await withdrawalHeader(reference, date, status);
    await withdrawalLine(reference, nik, debit, type, detailStatus, cashDate);
  };
  await withdrawal('PNR-UJI-1', '2025-09-11', 'POSTING', 100000);
  await withdrawalDebit('PNR-UJI-1', '2025-09-11', 'APPROVED', 100000);
  await withdrawal('PNR-UJI-OPEN', '2025-10-11', 'OPEN', 125000);
  await withdrawal('PNR-UJI-POSTING', '2025-10-10', 'POSTING', 130000);
  await withdrawalDebit('PNR-UJI-POSTING', '2025-10-10', 'POSTING', 130000, { detailStatus: null });
  await withdrawal('PNR-UJI-REJECTED', '2025-09-10', 'POSTING', 140000);
  await withdrawalDebit('PNR-UJI-REJECTED', '2025-09-10', 'REJECTED', 140000, { cashDate: '2025-09-20' });
  await withdrawal('PNR-UJI-DIRECT', '2025-09-09', 'APPROVED', 110000);
  await withdrawal('PNR-UJI-SHARED', '2025-09-08', 'OPEN', 150000);
  await withdrawal('PNR-UJI-SHARED', '2025-09-08', 'OPEN', 190000, M.b.nik);
  await withdrawal('PNR-UJI-FOREIGN', '2025-09-07', 'POSTING', 160000);
  await withdrawalDebit('PNR-UJI-FOREIGN', '2025-09-07', 'APPROVED', 160000, { nik: M.b.nik });
  await withdrawal('PNR-UJI-ZERO-DATE', '0000-00-00', 'REJECTED', 180000);
  const auditNik = M.resignedAndActive.nik;
  await withdrawal('PNR-UJI-DUPHEADER', '2025-09-06', 'POSTING', 170000, auditNik);
  await withdrawalDebit('PNR-UJI-DUPHEADER', '2025-09-06', 'APPROVED', 170000, { nik: auditNik });
  await withdrawalHeader('PNR-UJI-DUPHEADER', '2025-09-06', 'APPROVED');
  await withdrawal('PNR-UJI-DUPDETAIL', '2025-09-06', 'POSTING', 175000, auditNik);
  await withdrawalDebit('PNR-UJI-DUPDETAIL', '2025-09-06', 'APPROVED', 175000, { nik: auditNik });
  await withdrawalLine('PNR-UJI-DUPDETAIL', M.b.nik, 175000, savingsType, 'APPROVED');
  await withdrawal('PNR-UJI-AMOUNT', '2025-09-05', 'POSTING', 180000, auditNik);
  await withdrawalDebit('PNR-UJI-AMOUNT', '2025-09-05', 'APPROVED', 180000.01, { nik: auditNik });
  await withdrawal('PNR-UJI-TYPE', '2025-09-04', 'POSTING', 185000, auditNik);
  await withdrawalDebit('PNR-UJI-TYPE', '2025-09-04', 'APPROVED', 185000, { nik: auditNik, type: 'SIMPANAN WAJIB' });

  // ---- loans: an active Flat 1 % regular loan for A (24 x Rp1.240.000), started 10 months ago; one loan for B (IDOR checks)
  const loan = async (docNo, nik, name, principal, months, startOffset, paidCount) => {
    const start = at(startOffset);
    const pokok = principal / months, jasa = principal * 0.01;
    await run(`INSERT INTO trans_pinjaman (doc_no, doc_date, doc_status, status_bayar, status_pencairan, nik, nama, jenis_pinjaman, jenis_suku_bunga, biaya_suku_bunga, bank_pembiaya,
        plan_pinjaman, actual_pinjaman, plan_angsuran, actual_angsuran, plan_jangka_waktu, actual_jangka_waktu, awal_pinjaman, akhir_pinjaman, tgl_pencairan, nominal_pencairan, gaji_pokok,
        jasa_angsuran, kasbon_pinjaman, jasa_kasbon_pinjaman, remark_pelunasan, metode_pelunasan, pengajuan_mobile, publish)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,0,'','',0,1)`,
    [docNo, start.iso(1), 'APPROVED', 'BELUM LUNAS', 'APPROVED', nik, name, 'PINJAMAN REGULAR', 'Flat', '1.00', 'KOPERASI', principal, 0, pokok + jasa, 0, months, 0, start.iso(25), at(startOffset + months - 1).iso(25), start.iso(5), principal]);
    for (let k = 1; k <= months; k++) {
      const due = at(startOffset + k - 1).iso(25);
      await run('INSERT INTO trans_pinjaman_dtl (doc_no, nik_kar, ke_cicilan, tgl_cicilan, pokok_cicilan, bunga_cicilan, angsuran_cicilan, status_cicilan, rool_over, blokir, type_cicilan) VALUES (?,?,?,?,?,?,?,?,0,0,?)',
        [docNo, nik, k, due, pokok, jasa, pokok + jasa, k <= paidCount ? 'Bayar' : 'Belum Bayar', 'PAYROLL']);
    }
  };
  await loan('PJ-UJI-0001', M.a.nik, M.a.name, 24000000, 24, -10, 10);
  await loan('PJ-UJI-0002', M.b.nik, M.b.name, 6000000, 12, -3, 3);
  await run('INSERT INTO trans_pinjaman_pengajuan (doc_no, doc_date, doc_status, nik_kar, nama, jenis_pinjaman, total_pinjaman, lama_angsuran, is_payroll, is_online) VALUES (?,?,?,?,?,?,?,?,1,1)',
    ['PGJ-UJI-0001', at(0).iso(3), 'OPEN', M.a.nik, M.a.name, 'KASBON 1X POT', 1000000, 1]);

  // ---- Master Pinjaman Mobile and jenis pinjaman: same product parameters as the 30 Sep 2026 master (not personal data)
  await run('INSERT INTO m_pinjaman_mobile (id, jenis_pinjaman, min_nominal, max_nominal, min_jw, max_jw, jasa, status) VALUES ?', [[
    [1, 'PINJAMAN REGULAR', 1000000, 50000000, 6, 60, '1', 1], [2, 'KASBON', 100000, 2000000, 1, 10, '1', 1], [3, 'PINJAMAN KHUSUS', 1000000, 2000000, 1, 1, '1', 0]]]);
  await run("INSERT INTO m_jenis_pinjaman (id, jenis_pinjaman_code, jenis_pinjaman_name, jenis_bunga, is_active, max_angsuran, max_pinjaman) VALUES (1,'PINJAMAN REGULAR','PINJAMAN REGULAR','Flat','1',0,0),(3,'KASBON','KASBON','Flat','1',0,0)");

  // ---- payroll: 12 approved monthly batches with A's recorded components
  for (let off = -12; off < 0; off++) {
    const extra = off === -1 ? 0 : -90000;
    const mo = at(off); const no = `POT-UJI-${mo.y}${String(mo.m).padStart(2, '0')}`;
    await run('INSERT INTO trans_potongan_bulanan (doc_no, doc_date, doc_status, periode_potongan, periode_th, periode_bl, kd_group, total, is_mobile) VALUES (?,?,?,?,?,?,?,?,0)',
      [no, mo.iso(25), 'APPROVED', mo.iso(25), String(mo.y), String(mo.m).padStart(2, '0'), 'ANGGOTA', 1990000 + extra]);
    await run(`INSERT INTO trans_potongan_matrix (periode, nik_kar, nama, kd_group, SIMPANAN_WAJIB, SIMPANAN_SUKARELA, PIUTANG_DANA_KOP, JASA_PIUTANG_DANA_KOP, TOKO_TAMBUN, PPOB, potongan_toko, total_potongan)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [no, M.a.nik, M.a.name, 'ANGGOTA', 100000, 50000, 1000000, 240000, 450000 + extra, 150000, 450000 + extra, 1990000 + extra]);
  }

  // ---- SHU: 2025 published, 2024 not published (must stay hidden)
  await run("INSERT INTO trans_shu (doc_no, doc_status, periode_th, publish, total_simpanan, total_usaha) VALUES ('SHU-UJI-2025','APPROVED','2025',1,0,0),('SHU-UJI-2024','APPROVED','2024',0,0,0)");
  const shu = (no, year, v) => run(`INSERT INTO trans_shu_dtl (doc_no, periode_th, nik_kar, nama_kar, jasa_simpanan, jasa_transaksi_usaha, total_shu, total_shu_pembulatan, jasa_simpanan_sukarela, pembulatan_sukarela, pendapatan_shu)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [no, year, M.a.nik, M.a.name, ...v]);
  await shu('SHU-UJI-2025', '2025', [310000, 125000, 435000, 435000, 40000, 40000, 475000]);
  await shu('SHU-UJI-2024', '2024', [999000, 999000, 999000, 999000, 999000, 999000, 999000]);

  // ---- store: companies, catalog, A's sales/returns this month, orders
  await run("INSERT INTO db_company (id, company_name, status) VALUES (1,'TOKO S-MART TB II',1),(2,'TOKO S-MART MJ',1)");
  await run("INSERT INTO db_category (id, category_name, status) VALUES (1,'MAKANAN',1),(2,'MINUMAN BOTOL',1),(3,'RUMAH TANGGA',1)");
  await run("INSERT INTO db_units (id, unit_name, status) VALUES (1,'Pcs',1),(2,'Pack',1)");
  const items = [];
  const names = ['BERAS UJI 5 KG', 'MINYAK UJI 1 L', 'GULA UJI 1 KG', 'KOPI UJI SACHET', 'TEH UJI KOTAK', 'MIE UJI GORENG', 'SUSU UJI UHT 200 ML', 'AIR MINERAL UJI 600 ML', 'SABUN UJI CAIR', 'DETERJEN UJI 800 G',
    'BISKUIT UJI COKLAT', 'ROTI UJI TAWAR', 'KECAP UJI 520 ML', 'SAMBAL UJI 335 ML', 'TISU UJI 250 LBR', 'PASTA GIGI UJI', 'SAMPO UJI 170 ML', 'TELUR UJI 10 BTR', 'SARDEN UJI 155 G', 'JUS UJI JERUK 250 ML',
    'KERUPUK UJI 250 G', 'GARAM UJI 500 G', 'TEPUNG UJI 1 KG', 'MENTEGA UJI 200 G', 'CUKA UJI 150 ML', 'SIRUP UJI 460 ML', 'BATERAI UJI AA', 'SPONS UJI CUCI', 'PEWANGI UJI 900 ML', 'KACANG UJI 100 G'];
  names.forEach((n, i) => items.push([i + 1, `BRG-UJI-${String(i + 1).padStart(4, '0')}`, `899${String(i + 1).padStart(10, '0')}`, n, (i % 3) + 1, (i % 4 === 0) ? 2 : 1, 'Produk Jadi', 1, 1, 0, 3000 + i * 2500]));
  items.push([31, 'BRG-UJI-0031', '8990000000031', 'PRODUK UJI TANPA HARGA', 1, 1, 'Produk Jadi', 1, 1, 0, 0]);
  items.push([32, 'BRG-UJI-0032', 'SALDOPPOB', 'SALDO PPOB (TIDAK DIJUAL)', 1, 1, 'Produk Jadi', 1, 1, 0, 10000]);
  items.push([33, 'BRG-UJI-0033', '8990000000033', 'PRODUK UJI CABANG LAIN', 1, 1, 'Produk Jadi', 2, 1, 0, 9000]);
  items.push([34, 'BRG-UJI-0034', '8990000000034', 'PRODUK UJI NONAKTIF', 1, 1, 'Produk Jadi', 1, 0, 0, 9000]);
  await run('INSERT INTO db_items (id, item_code, custom_barcode, item_name, category_id, unit_id, type, company_id, status, status_so, sales_price) VALUES ?', [items]);
  const now = at(0), prev = at(-1);
  const lastDayPreviousMonth = prev.iso(new Date(Date.UTC(prev.y, prev.m, 0)).getUTCDate());
  const sale = (id, code, date, total, payment, company, ppob = 0, ppobType = null, nik = M.a.nik, { customerId = 0, pos = 1, saleStatus = 'Final' } = {}) => run(
    'INSERT INTO db_sales (id, sales_code, customer_id, nik_kar, customer_name, grand_total, sales_status, sales_date, payment_type, company_id, ppob, ppob_type, pos, status, payment_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)',
    [id, code, customerId, nik, 'ANGGOTA UJI', total, saleStatus, date, payment, company, ppob, ppobType, pos, saleStatus === 'Final' ? 'Paid' : 'Unpaid']);
  await sale(1, 'SL-UJI-0001', now.iso(2), 350000, 'Kredit', 1);
  await sale(2, 'SL-UJI-0002', now.iso(5), 200000, 'Kredit', 1);
  await sale(3, 'SL-UJI-0003', now.iso(3), 11000, 'Tunai', 1, 1, 'PULSA');
  await sale(4, 'SL-UJI-0004', lastDayPreviousMonth, 150000, 'Tunai', 2);
  await sale(5, 'SL-UJI-0005', now.iso(4), 999000, 'Kredit', 1, 0, null, M.b.nik);
  await sale(6, 'SL-UJI-CASH-A', now.iso(8), 28000, 'Cash', 1, 0, null, M.a.nik, { customerId: M.a.memberId });
  await sale(7, 'SL-UJI-CASH-B', now.iso(8), 39000, 'Cash', 1, 0, null, M.b.nik, { customerId: M.b.memberId });
  await sale(8, 'SL-UJI-CASH-CONFLICT', now.iso(7), 29100, 'Cash', 1, 0, null, M.a.nik, { customerId: M.b.memberId });
  await sale(9, 'SL-UJI-CASH-GUEST', now.iso(7), 29200, 'Cash', 1, 0, null, '0');
  await sale(10, 'SL-UJI-CASH-DRAFT', now.iso(7), 29300, 'Cash', 1, 0, null, M.a.nik, { customerId: M.a.memberId, saleStatus: 'Quotation' });
  await sale(11, 'SL-UJI-CASH-AMBIGUOUS', now.iso(7), 29400, 'Cash', 1, 0, null, M.resignedAndActive.nik);
  await sale(12, 'SL-UJI-CASH-ID-ONLY', now.iso(7), 29500, 'Cash', 1, 0, null, '0', { customerId: M.a.memberId });
  await sale(13, 'SL-UJI-CASH-LEGACY', now.iso(6), 16000, 'Tunai', 2);
  await sale(14, 'SL-UJI-CASH-NON-POS', now.iso(7), 29600, 'Cash', 1, 0, null, M.a.nik, { customerId: M.a.memberId, pos: 0 });

  const receiptLines = [
    [6, 1, 1, 'BARANG STRUK UJI', 2, 14000, 28000, 'Final', 1, 'Produk Jadi'],
    [6, 2, 1, 'BARANG CABANG LAIN', 1, 999, 999, 'Final', 1, 'Produk Jadi'],
    [6, 1, 1, 'BARANG NONAKTIF', 1, 999, 999, 'Final', 0, 'Produk Jadi'],
    [6, 1, 1, 'BARANG DRAF', 1, 999, 999, 'Quotation', 1, 'Produk Jadi'],
    [6, 1, 1, 'LAYANAN NONBARANG', 1, 999, 999, 'Final', 1, 'PPOB'],
    ...Array.from({ length: 51 }, () => [7, 1, 1, '', 1, 750, 750, 'Final', 1, 'Produk Jadi']),
  ];
  await run('INSERT INTO db_salesitems (sales_id, company_id, item_id, description, sales_qty, price_per_unit, total_cost, sales_status, status, item_type) VALUES ?', [receiptLines]);
  const creditReturnedOn = `${now.iso(6)} 10:00:00`;
  await run('INSERT INTO db_salesreturn (return_code, return_date, grand_total, sales_id, company_id, return_status, status, payment_type) VALUES ?', [[
    ['RT-UJI-0001', creditReturnedOn, 50000, 2, 1, 'Return', 1, 'Kredit'],
    ['RT-UJI-CREDIT-CANCEL', creditReturnedOn, 11000, 2, 1, 'Cancel', 1, 'Kredit'],
    ['RT-UJI-CREDIT-INACTIVE', creditReturnedOn, 12000, 2, 1, 'Return', 0, 'Kredit'],
    ['RT-UJI-CREDIT-WRONG-TENDER', creditReturnedOn, 13000, 2, 1, 'Return', 1, 'Cash'],
  ]]);
  const returnedOn = `${now.iso(9)} 10:00:00`;
  await run('INSERT INTO db_salesreturn (return_code, return_date, grand_total, sales_id, company_id, return_status, status) VALUES ?', [[
    ['RT-UJI-CASH-A', returnedOn, 7000, 6, 1, 'Return', 1],
    ['RT-UJI-CASH-FOREIGN', returnedOn, 9000, 6, 2, 'Return', 1],
    ['RT-UJI-CASH-INACTIVE', returnedOn, 9000, 6, 1, 'Return', 0],
    ['RT-UJI-CASH-B-CANCEL', returnedOn, 9000, 7, 1, 'Cancel', 1],
  ]]);
  await run(`INSERT INTO orders (id, order_code, customer_id, id_anggota, nik_kar, payment_status, order_status, order_group_id, order_amount, shipping_method_id, order_type, ppob, ppob_type, in_proses, created_at)
    VALUES (1,'ORD-UJI-0001',?,?,?,'paid','pending','grp-uji-1',102000,0,'default_type',1,'PLN',1,?)`, [String(M.a.userId), M.a.memberId, M.a.nik, `${now.iso(1)} 00:00:00`]);
  await run(`INSERT INTO orders (id, order_code, customer_id, id_anggota, nik_kar, payment_status, order_status, order_group_id, order_amount, shipping_method_id, order_type, ppob, ppob_type, in_proses, created_at)
    VALUES (2,'ORD-UJI-BOUNDARY',?,?,?,'paid','delivered','grp-uji-2',23000,0,'default_type',0,'',0,?)`, [String(M.a.userId), M.a.memberId, M.a.nik, `${lastDayPreviousMonth} 23:59:59`]);

  await run("INSERT INTO products (id, name, unit, unit_price, purchase_price, variant_product, shipping_cost, multiply_qty, temp_shipping_cost, is_shipping_cost_updated, ppob, paket_data, profit_margin, admin, driver_emoney, komisi) VALUES (5,'BERAS UJI 5 KG','Pcs',75000,0,0,0,0,0,0,0,0,0,0,0,0)");
  await run('INSERT INTO wishlists (customer_id, product_id) VALUES (?, 5)', [M.a.userId]);
  await run("INSERT INTO faqs (id, pertanyaan, jawaban) VALUES (1,'Pertanyaan uji: bagaimana cara melihat simpanan?','Jawaban uji: buka menu Simpanan pada beranda.'),(2,'Pertanyaan uji: kapan potongan payroll berlaku?','Jawaban uji: sesuai periode potongan koperasi.')");
  await run("INSERT INTO notifications (id, title, description, notification_count, status, type, created_at) VALUES (1,'Informasi uji','Pengumuman uji untuk lingkungan pengujian.',1,1,'Informasi',?)", [`${now.iso(1)} 08:00:00`]);
  await db.end();
}
