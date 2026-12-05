import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaKosipaGrantStore } from '../src/infrastructure/console/kosipa-grant-store.ts';
import { parseIntakeKeys, signIntakeRequest } from '@koperasi/application/member-intake/signature';

// P1 member requests in the Unified Console + the signed internal intake, against the ISOLATED synthetic stack (app server on :3230 from THIS checkout).
//   node --experimental-strip-types tests/kosipa-member-request-browser.mjs     (from apps/web)
// Requests use the signed internal endpoint. The test grants a disposable cooperative-wide actor the decision capability.
// Browser data, synthetic role changes and grants are scoped to this sentinel-verified stack.
const stack = await import('../../../integration/kosipa-full-access/local-stack.mjs');
const config = await stack.loadConfig();
const accounts = JSON.parse(readFileSync(new URL('../../../.local/kosipa-fa01/accounts.json', import.meta.url), 'utf8'));
const env = Object.fromEntries(readFileSync(new URL('../.env.kosipa-fa01', import.meta.url), 'utf8').split('\n').map((l) => /^([A-Z_0-9]+)="(.*)"$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const base = `http://127.0.0.1:${stack.APP_PORT}`;
const output = process.env.KFA_SCREENSHOTS || '/private/tmp/kfa01-browser';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
await mkdir(output, { recursive: true });
const consoleDb = new PrismaClient({ datasourceUrl: stack.dsn(config, 'console', stack.CONSOLE_DB, 1) });
const store = new PrismaKosipaGrantStore(consoleDb);
const root = await stack.rootConnection(config);
const q = async (sql, params = []) => (await root.query(sql, params))[0];
const keys = parseIntakeKeys(env.MEMBER_INTAKE_KEYS);
const RUN = Date.now().toString(36);
const browser = await chromium.launch({ headless: true });
const errors = []; const grants = [];
const PAGE = `${base}/console/kosipa/pengajuan-mobile`;
let viewerRoleChanged = false;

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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|422|503)|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await p.goto(`${base}/login`);
  await p.getByLabel('Username').fill(accounts[name].username); await p.getByLabel('Password').fill(accounts[name].password);
  await p.getByRole('button', { name: 'Masuk', exact: true }).click();
  await p.waitForURL(/\/console/);
  return { context, page: p };
}
const shot = (p, name) => p.screenshot({ path: `${output}/member-request-${name}.png`, fullPage: true });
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
  let loanDoc, dedDoc;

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
    await context.close();
  });

  await step('without the decide grant the cooperative-wide page lists requests read-only', async () => {
    const { context, page } = await session('admin');
    await page.goto(`${PAGE}?type=loan`);
    await page.getByRole('heading', { name: 'Pengajuan Anggota', level: 1 }).waitFor();
    await row(page, loanDoc).waitFor();
    assert.equal(await row(page, loanDoc).getByRole('button', { name: 'Tolak…' }).count(), 0);
    assert.equal(await page.getByText('Konversi menjadi pinjaman tetap di KOSIPA lama').count(), 0);
    assert.equal(await page.getByText('Perubahan belum aktif', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('region', { name: 'Ringkasan pengajuan' }).getByRole('link').count(), 4);
    await row(page, loanDoc).getByRole('button', { name: /Lihat detail/ }).click();
    await drawer(page).getByText(loanDoc, { exact: true }).waitFor();
    await drawer(page).getByText('Renovasi rumah', { exact: true }).waitFor();
    assert.equal(await drawer(page).getByRole('button', { name: 'Tolak…' }).count(), 0);
    await shot(page, 'drawer');
    await page.keyboard.press('Escape');
    await drawer(page).waitFor({ state: 'hidden' });
    assert.equal(await row(page, loanDoc).getByRole('button', { name: /Lihat detail/ }).evaluate(el => el === document.activeElement), true);
    await context.close();
  });

  const elevated = await q('UPDATE db_users SET role_id=1 WHERE id=? AND role_id=4', [stack.USERS.viewer]);
  assert.equal(elevated.affectedRows, 1);
  viewerRoleChanged = true;
  await grant(stack.USERS.viewer, 'kosipa.request.decide');

  await step('reject a loan request with a reason', async () => {
    const { context, page } = await session('viewer');
    await page.goto(`${PAGE}?type=loan`);
    await row(page, loanDoc).getByRole('button', { name: /Lihat detail/ }).click();
    const r = drawer(page);
    await r.getByRole('button', { name: 'Tolak…' }).click();
    await r.getByPlaceholder('Alasan penolakan (wajib)').fill('Slip gaji belum dilampirkan');
    await shot(page, 'reject');
    await r.getByRole('button', { name: 'Tolak', exact: true }).click();
    await page.getByText(`${loanDoc} ditolak.`).waitFor();
    const [db] = await q('SELECT doc_status, keterangan_riject FROM trans_pinjaman_pengajuan WHERE doc_no = ?', [loanDoc]);
    assert.deepEqual([db.doc_status, db.keterangan_riject], ['REJECTED', 'Slip gaji belum dilampirkan']);
    await context.close();
  });

  await step('approve a deduction change: active deduction and member amount follow', async () => {
    const { context, page } = await session('viewer');
    await page.goto(`${PAGE}?type=deduction`);
    await row(page, dedDoc).getByRole('button', { name: /Lihat detail/ }).click();
    const r = drawer(page);
    await r.getByRole('button', { name: 'Setujui…' }).click();
    await shot(page, 'approve');
    await r.getByRole('button', { name: 'Setujui Pengajuan', exact: true }).click();
    await page.getByText(`${dedDoc} disetujui.`).waitFor();
    const [a] = await q("SELECT doc_no, potongan_payroll FROM m_simpanan_aktif WHERE nik_kar = 'SKFA0001'");
    const [m] = await q('SELECT sim_wajib FROM m_anggota WHERE id = 9101');
    assert.deepEqual([a.doc_no, Number(a.potongan_payroll), Number(m.sim_wajib)], [dedDoc, 150_000, 150_000]);
    await context.close();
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
    if(viewerRoleChanged) await q('UPDATE db_users SET role_id=4 WHERE id=? AND role_id=1', [stack.USERS.viewer]);
  } finally { await browser.close(); await consoleDb.$disconnect(); await root.end(); }
}
