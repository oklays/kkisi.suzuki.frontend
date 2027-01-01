import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaKosipaGrantStore } from '../src/infrastructure/console/kosipa-grant-store.ts';
import { parseIntakeKeys, signIntakeRequest } from '@koperasi/application/member-intake/signature';
import { readLoanApplications } from '../../mobile_kkisi/src/server/kosipa/member.reader.ts';

// P1 member requests in the Unified Console + the signed internal intake, against the ISOLATED synthetic stack (app server on :3230 from THIS checkout).
//   node --experimental-strip-types tests/kosipa-member-request-browser.mjs     (from apps/web)
// Requests use the signed internal endpoint. The test grants a disposable cooperative-wide actor the decision capability.
// Browser data, synthetic role changes and grants are scoped to this sentinel-verified stack.
const stack = await import('../../../integration/kosipa-full-access/local-stack.mjs');
const config = await stack.loadConfig();
const accounts = JSON.parse(readFileSync(new URL('../../../.local/kosipa-fa01/accounts.json', import.meta.url), 'utf8'));
const env = Object.fromEntries(readFileSync(new URL('../.env.kosipa-fa01', import.meta.url), 'utf8').split('\n').map((l) => /^([A-Z_0-9]+)="(.*)"$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const port = process.env.KFA_BROWSER_PORT ?? String(stack.APP_PORT);
assert.match(port, /^\d{4,5}$/);
const base = `http://127.0.0.1:${port}`;
const output = process.env.KFA_SCREENSHOTS || '/private/tmp/kfa01-browser';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
await mkdir(output, { recursive: true });
const root = await stack.rootConnection(config);
// Fixture administration follows the sentinel check and does not consume the app reader's two connections.
const consoleDb = new PrismaClient({ datasourceUrl: `mysql://root:${encodeURIComponent(config.rootPassword)}@127.0.0.1:${config.port}/${stack.CONSOLE_DB}?connection_limit=1` });
const store = new PrismaKosipaGrantStore(consoleDb);
const q = async (sql, params = []) => (await root.query(sql, params))[0];
const keys = parseIntakeKeys(env.MEMBER_INTAKE_KEYS);
const RUN = Date.now().toString(36);
const browser = await chromium.launch({ headless: true });
const errors = []; const grants = [];
const PAGE = `${base}/console/kosipa/pengajuan-mobile`;
let viewerRoleChanged = false;
let existingSalary;
const payrollMenuId = 92610;
let payrollGrantCreated = false;
let activeScheduleId;
let approvedRequestId;

const cleanup = async () => {
  await q("DELETE FROM trans_pinjaman_pengajuan WHERE nik_kar = 'SKFA0001' AND doc_no LIKE 'PGJ-MBL-%'");
  await q("DELETE FROM trans_simpanan_pengajuan WHERE nik_kar = 'SKFA0001'");
  await q("DELETE FROM m_simpanan_aktif WHERE nik_kar = 'SKFA0001'");
  await q('UPDATE m_anggota SET sim_wajib = 0 WHERE id = 9101');
};
async function intake(body) {
  const text = JSON.stringify(body);
  const res = await fetch(`${base}/api/internal/member-requests`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kkisi-intake': signIntakeRequest(keys, { method: 'POST', path: '/api/internal/member-requests', body: text }) }, body: text });
  return { status: res.status, body: await res.json() };
}
async function session(name) {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|422|503)|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await p.goto(`${base}/login`);
  await p.getByLabel('Username').fill(accounts[name].username); await p.getByLabel('Password').fill(accounts[name].password);
  await p.getByRole('button', { name: 'Masuk', exact: true }).click();
  await p.waitForURL(/\/console/);
  return { context, page: p };
}
const shot = (p, name, fullPage = true) => p.screenshot({ path: `${output}/member-request-${name}.png`, fullPage, animations: 'disabled' });
const noOverflow = async (p, label) => {
  for (const [width,height] of [[1920,1080],[1650,930],[1440,900],[1366,768],[1280,800],[768,1024],[375,812]]) {
    await p.setViewportSize({ width, height });
    let o = 0; for (let i = 0; i < 10; i++) { o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o <= 0) break; await p.waitForTimeout(50); }
    assert.ok(o <= 0, `${label}: overflow ${o}px at ${width}`);
    await shot(p, `${label}-${width}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 });
};
const grant = async (user, capability) => {
  const id = await store.request({ consoleUserId: user, capability, requestedBy: stack.USERS.admin, requestedAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), reason: 'uji e2e pengajuan anggota' });
  assert.equal(await store.decide(id, 'active', stack.USERS.second, new Date(), null), true); grants.push(id);
};
const row = (p, docNo) => p.locator(`tr[data-request="${docNo}"]`);
const step = async (name, fn) => { await fn(); console.log(`ok   ${name}`); };
const drawer = (page) => page.getByRole('dialog', { name: 'Detail pengajuan' });
const refInput = (page) => page.getByRole('searchbox', { name: 'No. Pengajuan' });

try {
  await cleanup();
  await q("INSERT INTO m_simpanan_aktif (doc_no, jenis_simpanan, nik_kar, nama_kar, kd_group, potongan_old, potongan_payroll, status, periode_start, periode_end, is_mobile) VALUES ('OLD','SIMPANAN WAJIB','SKFA0001','SYNTH ANGGOTA KFA 1','ANGGOTA',0,100000,1,'2026-01-01','2026-12-31',0)");
  const member = { memberId: 9101, userId: 9100, nik: 'SKFA0001' };
  const [salary] = await q('SELECT gaji FROM m_anggota WHERE id = 9101');
  existingSalary = salary.gaji;
  await q('UPDATE m_anggota SET gaji = 8427890 WHERE id = 9101');
  const payrollMenus = await q("SELECT id FROM ref_menu WHERE url = 'payroll/matrix_c'");
  if (!payrollMenus.length) {
    await q("INSERT INTO ref_menu (id,nama_menu,url,status,parent_id,jenis_menu,akses_menu) VALUES (?, 'SYNTH Payroll', 'payroll/matrix_c',1,0,'WEB','PRIVATE')", [payrollMenuId]);
    payrollGrantCreated = true;
    await q('INSERT INTO ref_menu_akses (id,id_menu,id_group,status,tambah,edit,hapus,posting,approved) VALUES (?,?,9101,1,0,0,0,0,0)', [payrollMenuId,payrollMenuId]);
  }
  const schedule = await q("INSERT INTO trans_pinjaman_dtl (doc_no,nik_kar,doc_no_cicilan,ke_cicilan,tgl_cicilan,pokok_cicilan,angsuran_cicilan,status_cicilan,rool_over) VALUES ('PIN20261000777','SKFA0001',?,1,'2026-12-10',0,42000,'Belum Bayar',0)", [`KFA-QA-${RUN}`]);
  activeScheduleId = schedule.insertId;
  let loanDoc, dedDoc, detailHref;

  await step('signed internal intake records a loan and a deduction request (and replays)', async () => {
    const loan = await intake({ kind: 'loan', clientKey: `idem-browser-loan-${RUN}`, member, productId: 9160, amountRp: 5_000_000, months: 12, purpose: 'Renovasi rumah' });
    assert.equal(loan.status, 201, JSON.stringify(loan.body));
    loanDoc = loan.body.docNo;
    assert.equal((await intake({ kind: 'loan', clientKey: `idem-browser-loan-${RUN}`, member, productId: 9160, amountRp: 5_000_000, months: 12, purpose: 'Renovasi rumah' })).status, 200);
    const ded = await intake({ kind: 'deduction', clientKey: `idem-browser-ded-${RUN}`, member, savingsType: 'SIMPANAN WAJIB', requestedRp: 150_000 });
    assert.equal(ded.status, 201, JSON.stringify(ded.body));
    dedDoc = ded.body.docNo;
    const unsigned = await fetch(`${base}/api/internal/member-requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unsigned.status, 401);
  });

  await step('branch-bound roles cannot list or fetch cooperative-wide requests', async () => {
    const { context, page } = await session('operator');
    await page.goto(`${PAGE}?type=loan`);
    const list = await context.request.get(`${base}/api/kosipa/member-requests?type=loan`);
    const detail = await context.request.get(`${base}/api/kosipa/member-requests?type=loan&docNo=${loanDoc}`);
    assert.deepEqual([list.status(), detail.status()], [403,403]);
    const forbidden = await context.request.post(`${base}/api/kosipa/member-requests/loan/${loanDoc}/reject`, { data: {} });
    assert.equal(forbidden.ok(), false);
    const [{ id }] = await q('SELECT id FROM trans_pinjaman_pengajuan WHERE doc_no=?', [loanDoc]);
    await page.goto(`${PAGE}/pinjaman/${id}`);
    await page.getByRole('heading', { name: 'Akses ditolak' }).waitFor();
    await context.close();
  });

  await step('without the decide grant the cooperative-wide page lists requests read-only', async () => {
    const { context, page } = await session('admin');
    await page.goto(`${PAGE}?type=loan&status=OPEN&search=${loanDoc}&channel=pwa`);
    await page.getByRole('heading', { name: 'Pengajuan Anggota', level: 1 }).waitFor();
    await row(page, loanDoc).waitFor();
    const eye = row(page, loanDoc).getByRole('link', { name: /Lihat detail/ });
    detailHref = await eye.getAttribute('href');
    assert.match(detailHref, /pinjaman\/\d+\?/);
    await shot(page, 'loan-list-before-open');
    await eye.click();
    await page.getByRole('heading', { name: 'Detail Pengajuan Pinjaman', level: 1 }).waitFor();
    await page.getByText('Renovasi rumah', { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).count(), 0);
    assert.equal(await page.getByRole('textbox', { name: 'Nominal Pinjaman' }).getAttribute('readonly'), '');
    await page.waitForURL(base + detailHref);
    await page.goBack();
    await page.waitForURL(url => url.pathname === new URL(PAGE).pathname && url.searchParams.get('search') === loanDoc);
    await row(page, loanDoc).waitFor();
    await page.goForward();
    await page.waitForURL(base + detailHref);
    await page.reload();
    await page.getByText('Renovasi rumah', { exact: true }).waitFor();
    const newTab = await context.newPage();
    await newTab.goto(base + detailHref);
    await newTab.getByText('Renovasi rumah', { exact: true }).waitFor();
    await newTab.goto(`${PAGE}/pinjaman/invalid`);
    await newTab.getByText('Pengajuan pinjaman tidak ditemukan', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Kembali', exact: true }).click();
    await row(page, loanDoc).waitFor();
    assert.equal(await page.getByLabel('Status', { exact: true }).inputValue(), 'OPEN');
    assert.equal(await page.getByLabel('Kanal', { exact: true }).inputValue(), 'pwa');
    assert.equal(await refInput(page).inputValue(), loanDoc);
    await context.close();
  });

  const elevated = await q('UPDATE db_users SET role_id=1 WHERE id=? AND role_id=4', [stack.USERS.viewer]);
  assert.equal(elevated.affectedRows, 1);
  viewerRoleChanged = true;
  await grant(stack.USERS.viewer, 'kosipa.request.decide');

  await step('Proses Pengajuan opens the legacy Konfirmasi workspace only while posting access is active', async () => {
    const [menu] = await q("SELECT id, status FROM ref_menu WHERE UPPER(url) = 'MOBILE/PINJAMAN_MOBILE_C' ORDER BY id LIMIT 1");
    assert.ok(menu, 'synthetic mobile-loan menu exists');
    const [access] = await q('SELECT id, status, posting FROM ref_menu_akses WHERE id_menu=? AND id_group=9101 ORDER BY id LIMIT 1', [menu.id]);
    assert.ok(access, 'synthetic mobile-loan group access exists');
    const { context, page } = await session('viewer');
    try {
      await page.goto(base + detailHref);
      const processButton = page.getByRole('button', { name: 'Proses Pengajuan', exact: true });
      assert.equal(await processButton.isDisabled(), true, 'legacy fence disables handoff');
      await q('UPDATE ref_menu SET status=1 WHERE id=?', [menu.id]);
      await q('UPDATE ref_menu_akses SET status=1, posting=0 WHERE id=?', [access.id]);
      await page.reload();
      assert.equal(await processButton.isDisabled(), true, 'menu access alone is insufficient');
      await q('UPDATE ref_menu_akses SET posting=1 WHERE id=?', [access.id]);
      await page.reload();
      if (process.env.KFA_LEGACY_HANDOFF_TEST !== '1') return;
      await context.route('http://127.0.0.1:8340/**', route => route.fulfill({ contentType: 'text/plain', body: 'Synthetic legacy navigation' }));
      await processButton.click();
      const dialog = page.getByRole('dialog', { name: 'Proses Pengajuan Pinjaman' });
      await dialog.getByText(loanDoc, { exact: true }).waitFor();
      await shot(page, 'loan-detail-process-modal');
      const popup = page.waitForEvent('popup');
      await dialog.getByRole('link', { name: 'Buka KOSIPA Lama' }).click();
      const legacy = await popup;
      await legacy.getByText('Synthetic legacy navigation').waitFor();
      const url = new URL(legacy.url());
      assert.equal(url.pathname, '/mobile/pinjaman_mobile_c/detail');
      assert.equal(url.searchParams.get('doc_no'), loanDoc);
      assert.equal(url.searchParams.get('id_sub_menu'), String(menu.id));
      const [row] = await q('SELECT doc_status FROM trans_pinjaman_pengajuan WHERE doc_no=?', [loanDoc]);
      assert.equal(row.doc_status, 'OPEN');
      assert.equal((await q('SELECT id FROM trans_pinjaman WHERE doc_no=?', [loanDoc])).length, 0);
    } finally {
      await q('UPDATE ref_menu_akses SET status=?, posting=? WHERE id=?', [access.status, access.posting, access.id]);
      await q('UPDATE ref_menu SET status=? WHERE id=?', [menu.status, menu.id]);
      await context.close();
    }
  });

  await step('simulate, reset and reject a loan from the dedicated workspace', async () => {
    const { context, page } = await session('viewer');
    let calculations = 0;
    page.on('request', request => { if (request.url().endsWith('/simulation')) calculations += 1; });
    await page.goto(base + detailHref);
    await page.getByRole('heading', { name: 'Jadwal Angsuran', exact: true }).waitFor();
    assert.equal(calculations, 0, 'the first simulation is included in the server-rendered page');
    await page.getByRole('heading', { name: 'Analisis Potongan Gaji', exact: true }).waitFor();
    await page.getByText('Rp8.427.890', { exact: true }).first().waitFor();
    const active = page.getByRole('table', { name: 'Kartu pinjaman aktif anggota' });
    await active.getByText('PIN20261000777', { exact: true }).waitFor();
    await active.getByText('Rp0', { exact: true }).waitFor();
    await active.getByText('1 ×', { exact: true }).waitFor();
    await noOverflow(page, 'loan-detail');
    await page.setViewportSize({ width: 1650, height: 930 });
    await page.locator('#console-nav').waitFor();
    await shot(page, 'loan-detail-desktop', false);
    const form = page.getByRole('textbox', { name: 'Nominal Pinjaman' });
    await form.fill('6000000');
    await page.getByLabel('Jangka Waktu (Tenor)').selectOption('6');
    await page.getByText('Parameter berubah.', { exact: false }).waitFor();
    const sim = page.waitForResponse(r => r.url().endsWith('/simulation'));
    await page.getByRole('button', { name: 'Hitung Simulasi', exact: true }).click();
    const applied = await (await sim).json();
    assert.equal(applied.schedule.totalPrincipalSen, 600000000);
    assert.equal(applied.schedule.rows.length, 6);
    await page.getByText('Parameter berubah.', { exact: false }).waitFor({ state: 'hidden' });
    await page.getByText('Rincian Pengajuan', { exact: true }).click();
    await shot(page, 'loan-detail-simulation');
    await form.fill('999');
    await page.getByRole('button', { name: 'Hitung Simulasi', exact: true }).click();
    await page.getByText('Nominal berada di luar batas produk pinjaman.').waitFor();
    const reset = page.waitForResponse(r => r.url().endsWith('/simulation'));
    await page.getByRole('button', { name: 'Reset Simulasi', exact: true }).click();
    assert.equal((await (await reset).json()).schedule.totalPrincipalSen, 500000000);
    await page.getByText('Parameter berubah.', { exact: false }).waitFor({ state: 'hidden' });
    const [before] = await q('SELECT total_pinjaman, lama_angsuran, doc_status FROM trans_pinjaman_pengajuan WHERE doc_no=?', [loanDoc]);
    assert.deepEqual([Number(before.total_pinjaman), before.lama_angsuran, before.doc_status], [5_000_000, 12, 'OPEN']);
    assert.equal((await q('SELECT id FROM trans_pinjaman WHERE doc_no=?', [loanDoc])).length, 0);
    await page.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).click();
    const r = page.getByRole('dialog', { name: 'Tolak Pengajuan Pinjaman' });
    assert.equal(await r.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).isDisabled(), true);
    await r.getByRole('textbox', { name: 'Alasan Penolakan' }).fill('Slip gaji belum dilampirkan');
    await shot(page, 'loan-detail-reject-modal');
    await r.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).click();
    await page.getByText('Pengajuan ditolak. Slip gaji belum dilampirkan', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('Pengajuan ditolak. Slip gaji belum dilampirkan', { exact: true }).waitFor();
    await page.getByText('Riwayat Pengajuan', { exact: true }).click();
    await shot(page, 'loan-detail-rejected');
    const [db] = await q('SELECT doc_status, keterangan_riject, ud_usr, ud FROM trans_pinjaman_pengajuan WHERE doc_no = ?', [loanDoc]);
    assert.deepEqual([db.doc_status, db.keterangan_riject], ['REJECTED', 'Slip gaji belum dilampirkan']);
    assert.ok(db.ud_usr && db.ud);
    const memberView = (await readLoanApplications(root, ['SKFA0001'])).find(row => row.docNo === loanDoc);
    assert.equal(memberView?.status, 'REJECTED');
    assert.equal(memberView?.rejection, 'Slip gaji belum dilampirkan');
    await context.close();
  });

  await step('an already approved document displays final terms alongside original application values', async () => {
    const request = await q(`INSERT INTO trans_pinjaman_pengajuan (doc_no, doc_date, doc_status, nik_kar, nama, bagian, jenis_pinjaman, total_pinjaman, lama_angsuran, doc_remarks, is_payroll)
      VALUES ('PIN20261000777','2026-10-01','APPROVED','SKFA0001','SYNTH ANGGOTA KFA 1','SYNTH PRODUKSI','SYNTH Pinjaman Reguler',13000000,15,'Pengajuan historis sintetis',1)`);
    approvedRequestId = request.insertId;
    const { context, page } = await session('viewer');
    await page.goto(`${PAGE}/pinjaman/${approvedRequestId}`);
    const result = page.getByRole('region', { name: 'Parameter Pinjaman Disetujui' });
    await result.getByText('Rp12.000.000', { exact: true }).waitFor();
    await page.getByRole('region', { name: 'Informasi Pengajuan' }).getByText('Rp13.000.000', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Proses Pengajuan', exact: true }).count(), 0);
    await shot(page, 'loan-detail-approved-fixture');
    await context.close();
  });

  await step('approve a deduction change: active deduction and member amount follow', async () => {
    const { context, page } = await session('viewer');
    await page.goto(`${PAGE}?type=deduction`);
    await row(page, dedDoc).getByRole('button', { name: /Lihat detail/ }).click();
    const r = drawer(page);
    await r.getByRole('button', { name: 'Setujui', exact: true }).click();
    await shot(page, 'approve');
    await r.getByRole('button', { name: 'Ya, setujui' }).click();
    await page.getByText(`${dedDoc} disetujui.`).waitFor();
    const [a] = await q("SELECT doc_no, potongan_payroll FROM m_simpanan_aktif WHERE nik_kar = 'SKFA0001'");
    const [m] = await q('SELECT sim_wajib FROM m_anggota WHERE id = 9101');
    assert.deepEqual([a.doc_no, Number(a.potongan_payroll), Number(m.sim_wajib)], [dedDoc, 150_000, 150_000]);
    await context.close();
  });

  await step('a supervisor role without a grant decides a deduction while the legacy screen is open; secure-link evidence is enforced', async () => {
    const seed = (doc, remarks) => q(`INSERT INTO trans_simpanan_pengajuan (doc_no, doc_date, doc_status, nik_kar, nama, jenis_simpanan, potongan_old, potongan, awal_potong_bulan, awal_potong_tahun, remarks, status_notif)
      VALUES (?, DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR)), 'OPEN', 'SKFA0001', 'SYNTH ANGGOTA KFA 1', 'SIMPANAN WAJIB', 150000, 200000, '01', '2027', ?, 0)`, [doc, remarks]);
    const plain = `PPS-MBL-SPV-${RUN}`, secure = `PPS-MBL-SEC-${RUN}`;
    await seed(plain, 'PWA_ANGGOTA'); await seed(secure, 'SECURE_LINK');
    const menus = await q("SELECT id, status FROM ref_menu WHERE url = 'mobile/pengajuan_mobile_c'");
    await q('UPDATE db_users SET role_id=3 WHERE id=?', [stack.USERS.viewer]);
    assert.equal(await store.revoke(grants[0], stack.USERS.admin, new Date(), 'uji peran supervisor'), true);
    await q("UPDATE ref_menu SET status=1 WHERE url = 'mobile/pengajuan_mobile_c'");
    await q("INSERT IGNORE INTO db_roles (id, role_name, description, status) VALUES (3, 'Kepala Toko', '', 1)");
    let context, page;
    try {
      ({ context, page } = await session('viewer'));
      assert.equal((await context.request.get(`${base}/api/kosipa/member-requests?type=loan`)).status(), 403);
      await page.goto(`${PAGE}?type=deduction&status=ALL`);
      await row(page, secure).getByRole('button', { name: /Lihat detail/ }).click();
      const d = drawer(page);
      await d.getByText('Tautan publik').waitFor();
      // Every action button stays whole: inside the viewport, label not clipped, with its icon, in each state and window size.
      const whole = async (label) => {
        for (const [width, height] of [[1440, 900], [1366, 600], [768, 1024], [375, 667], [320, 480]]) {
          await page.setViewportSize({ width, height });
          const problems = await d.locator('.req-act').evaluateAll((buttons) => buttons.flatMap((b) => {
            const r = b.getBoundingClientRect();
            return r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth || b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1 ? [`${b.textContent} ${JSON.stringify(r)}`] : [];
          }));
          assert.deepEqual(problems, [], `${label} ${width}x${height}`);
          await shot(page, `drawer-${label}-${width}`, false);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      };
      assert.equal(await d.locator('.req-act svg').count(), 2);
      assert.deepEqual(await d.locator('.req-act').evaluateAll((b) => b.map((x) => [x.textContent, getComputedStyle(x).fontSize, getComputedStyle(x).fontWeight])), [['Tolak', '14px', '700'], ['Setujui', '14px', '700']]);
      await whole('idle');
      await d.getByRole('button', { name: 'Setujui', exact: true }).click(); await whole('approve'); await d.getByRole('button', { name: 'Batal' }).click();
      await d.getByRole('button', { name: 'Tolak', exact: true }).click(); await whole('reject'); await d.getByRole('button', { name: 'Batal' }).click();
      await d.getByRole('button', { name: 'Setujui', exact: true }).click();
      await d.getByRole('button', { name: 'Ya, setujui' }).click();
      await d.getByRole('alert').waitFor();
      const [open] = await q('SELECT doc_status FROM trans_simpanan_pengajuan WHERE doc_no=?', [secure]);
      assert.equal(open.doc_status, 'OPEN');
      await d.getByRole('button', { name: 'Tutup detail' }).click();
      await row(page, plain).getByRole('button', { name: /Lihat detail/ }).click();
      await d.getByRole('button', { name: 'Tolak', exact: true }).click();
      await d.getByLabel('Alasan penolakan').fill('Diminta dibatalkan anggota');
      await d.getByRole('button', { name: 'Ya, tolak' }).click();
      await page.getByText(`${plain} ditolak.`).waitFor();
      const [entry] = await q(`SELECT capability, reason FROM \`${stack.LEDGER_DB}\`.kosipa_command_ledger WHERE subject_ref=?`, [plain]);
      assert.deepEqual([entry.capability, entry.reason], ['kosipa.deduction.decide', 'Diminta dibatalkan anggota']);
    } finally {
      await context?.close();
      for (const m of menus) await q('UPDATE ref_menu SET status=? WHERE id=?', [m.status, m.id]);
      await q('UPDATE db_users SET role_id=1 WHERE id=?', [stack.USERS.viewer]);
    }
  });

  await step('filters, status summary and pagination use synthetic records', async () => {
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0,7);
    assert.match(month, /^\d{4}-\d{2}$/);
    const seedLoan = `INSERT INTO trans_pinjaman_pengajuan
      (doc_no, doc_date, doc_status, nik_kar, nama, bagian, jenis_pinjaman, total_pinjaman, lama_angsuran, doc_remarks, is_payroll)
      VALUES (?, ?, ?, 'SKFA0001', 'SYNTH ANGGOTA KFA 1', 'SYNTH PRODUKSI', ?, ?, 8, 'Kebutuhan rumah tangga', 1)`;
    for(let i=0;i<24;i++) await q(seedLoan, [`PGJ-MBL-QA-${RUN}-${i}`, `${month}-01`, ['OPEN','APPROVED','REJECTED','POSTING'][i%4], i%2 ? 'SYNTH Pinjaman Reguler' : 'SYNTH Pinjaman Uji', 3000000+i*125000]);
    const seedSavings = `INSERT INTO trans_simpanan_pengajuan
      (doc_no, doc_date, doc_status, nik_kar, nama, bagian, jenis_simpanan, potongan_old, potongan, awal_potong_bulan, awal_potong_tahun, remarks, status_notif)
      VALUES (?, ?, ?, 'SKFA0001', 'SYNTH ANGGOTA KFA 1', 'SYNTH PRODUKSI', 'SIMPANAN WAJIB', 100000, ?, ?, ?, ?, 0)`;
    for(let i=0;i<9;i++) await q(seedSavings, [`PPS-MBL-QA-${RUN}-${i}`, `${month}-01`, ['OPEN','APPROVED','REJECTED'][i%3], 125000+i*10000, Number(month.slice(5)), Number(month.slice(0,4)), i%2 ? 'PWA_ANGGOTA' : 'SECURE_LINK']);
    const { context, page } = await session('viewer');
    await page.goto(`${PAGE}?type=loan&status=ALL&month=${month}`);
    await page.getByRole('heading', { name: 'Pengajuan Pinjaman' }).waitFor();
    assert.equal(await page.locator('tr[data-request]').count(), 20);
    const first = await page.locator('tr[data-request]').first().getAttribute('data-request');
    await page.getByRole('link', { name: 'Halaman 2', exact: true }).click();
    await page.waitForURL(/page=2/);
    assert.notEqual(await page.locator('tr[data-request]').first().getAttribute('data-request'), first);
    await page.getByLabel('Pengajuan per halaman').selectOption('10');
    await page.getByRole('button', { name: 'Tampilkan', exact: true }).click();
    await page.waitForURL(/pageSize=10/);
    assert.equal(await page.locator('tr[data-request]').count(), 10);
    await page.getByRole('region', { name: 'Ringkasan pengajuan' }).getByRole('link', { name: /Menunggu/ }).click();
    await page.waitForURL(/status=OPEN/);
    assert.equal(await page.getByLabel('Status', { exact: true }).inputValue(), 'OPEN');
    await page.getByLabel('Jenis Pinjaman').selectOption('SYNTH Pinjaman Reguler');
    await page.getByLabel('Kanal', { exact: true }).selectOption('pwa');
    await page.getByRole('button', { name: 'Terapkan', exact: true }).click();
    await page.waitForURL(/channel=pwa/);
    await refInput(page).fill(`PGJ-MBL-QA-${RUN}-999`);
    await page.getByRole('button', { name: 'Terapkan', exact: true }).click();
    await page.getByText('Tidak ada pengajuan', { exact: true }).waitFor();
    await shot(page,'empty');
    await page.getByRole('link', { name: 'Reset', exact: true }).click();
    await page.getByRole('heading', { name: 'Pengajuan Pinjaman' }).waitFor();
    await noOverflow(page, 'loan');
    await page.getByRole('navigation', { name: 'Jenis pengajuan' }).getByRole('link', { name: 'Simpanan', exact: true }).click();
    await page.getByRole('heading', { name: 'Pengajuan Simpanan' }).waitFor();
    await page.getByText('+Rp25.000', { exact: true }).first().waitFor();
    await noOverflow(page, 'deduction');
    await context.close();
  });

  assert.deepEqual(errors, [], errors.join('\n'));
  console.log('member request browser suite: all steps passed');
} finally {
  try {
    for (const g of grants) await store.revoke(g, stack.USERS.admin, new Date(), 'selesai uji e2e').catch(() => undefined);
    await cleanup();
    if (approvedRequestId) await q('DELETE FROM trans_pinjaman_pengajuan WHERE id=?', [approvedRequestId]);
    if (activeScheduleId) await q('DELETE FROM trans_pinjaman_dtl WHERE id=?', [activeScheduleId]);
    if (existingSalary !== undefined) await q('UPDATE m_anggota SET gaji=? WHERE id=9101', [existingSalary]);
    if (payrollGrantCreated) {
      await q('DELETE FROM ref_menu_akses WHERE id=?', [payrollMenuId]);
      await q('DELETE FROM ref_menu WHERE id=?', [payrollMenuId]);
    }
    if(viewerRoleChanged) await q('UPDATE db_users SET role_id=4 WHERE id=? AND role_id=1', [stack.USERS.viewer]);
  } finally { await browser.close(); await consoleDb.$disconnect(); await root.end(); }
}
