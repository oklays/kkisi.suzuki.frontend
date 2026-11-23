// End-to-end journeys in a real browser against the PRODUCTION build (`next build` first) and the synthetic stack.
// Run: pnpm --filter @koperasi/mobile-kkisi build && pnpm --filter @koperasi/mobile-kkisi test:e2e
// Screenshots: docs/mobile_design_pwa/implementation/screenshots/ (E2E_SCREENSHOTS=0 to skip).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium, devices, webkit } from 'playwright';
import { env as stackEnv } from '../../integration/stack.mjs';
import { MEMBERS, TEST_PASSWORD, seed } from '../../integration/seed.mjs';
import { loadConfig } from '../../integration/stack.mjs';
import { businessMonth, monthLong, monthShort } from '../../src/lib/utils/dates.ts';

const PORT = 3240;
const B = `http://127.0.0.1:${PORT}`;
const app = new URL('../../', import.meta.url);
const shots = new URL('../../../../docs/mobile_design_pwa/implementation/screenshots/', import.meta.url).pathname;
const SHOOT = process.env.E2E_SCREENSHOTS !== '0';
const financialShots = process.env.E2E_FINANCIAL_SCREENSHOTS;
const results = [];
mkdirSync(shots, { recursive: true });
if (financialShots) mkdirSync(financialShots, { recursive: true });

async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t }); console.log(`ok   ${name}`); }
  catch (e) { results.push({ name, ok: false, error: String(e?.message ?? e).split('\n')[0] }); console.log(`FAIL ${name}\n     ${String(e?.stack ?? e).split('\n').slice(0, 4).join('\n     ')}`); }
}

async function startServer() {
  const cfg = loadConfig();
  await seed(null, cfg.rootPassword, cfg.port, 'kkisi_mobile_legacy');
  const child = spawn(new URL('node_modules/.bin/next', app).pathname, ['start', '-H', '127.0.0.1', '-p', String(PORT)], { cwd: app.pathname, env: { ...process.env, ...stackEnv(), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${B}/health`)).ok) return child; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill(); throw new Error('server did not start (run `next build` first)');
}

const h1 = (page) => page.locator('h1').first().textContent();
const deductionAction = (page) => page.getByRole('link', { name: 'Ajukan perubahan potongan', exact: true });
const captureFinancial = (page, name) => financialShots ? page.screenshot({ path: `${financialShots}/${name}.png` }) : undefined;

async function assertDeductionDock(page) {
  const action = deductionAction(page);
  const nav = page.getByRole('navigation', { name: 'Navigasi utama' });
  await action.waitFor();
  assert.equal(await action.count(), 1);
  const [ctaBox, navBox] = await Promise.all([action.boundingBox(), nav.boundingBox()]);
  assert.ok(ctaBox && navBox && ctaBox.height >= 44 && ctaBox.y >= 0 && ctaBox.y + ctaBox.height <= navBox.y);
  assert.ok(Math.abs(navBox.y + navBox.height - page.viewportSize().height) < 2);
  return ctaBox;
}

const server = await startServer();
const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'id-ID', timezoneId: 'Asia/Jakarta', serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('response', (r) => { if (r.status() === 403) consoleErrors.push(`403 ${r.request().method()} ${new URL(r.url()).pathname}`); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(401|net::ERR_INTERNET_DISCONNECTED)/.test(m.text())) consoleErrors.push(m.text()); });

  await step('unauthenticated deep link redirects to Masuk and keeps the target', async () => {
    await page.goto(`${B}/simpanan?tab=setoran`);
    assert.match(page.url(), /\/masuk\?next=%2Fsimpanan%3Ftab%3Dsetoran/);
    assert.equal(await h1(page), 'Selamat datang kembali');
    assert.equal(await page.getByText('Lanjut sebagai tamu').count(), 0);
    await page.getByText('Bersama Membangun Kesejahteraan').waitFor();
    await page.getByText('Akses aman untuk anggota KKISI TB2').waitFor();
  });
  await step('unauthenticated API call is 401 JSON, never data', async () => {
    const r = await fetch(`${B}/api/belanja/harga?items=1:1`);
    assert.equal(r.status, 401);
    assert.equal((await r.json()).error, 'UNAUTHENTICATED');
  });
  await step('wrong password shows a generic error and clears the password', async () => {
    await page.locator('button[type=submit]:not([disabled])').waitFor();
    await page.fill('#identity', MEMBERS.a.nik); await page.fill('#password', 'salah-sekali'); await page.click('button[type=submit]');
    await page.getByText('NIK/email/telepon atau password tidak sesuai.').waitFor();
    assert.equal(await page.inputValue('#password'), '');
  });
  await step('login + wrong PIN + correct PIN lands on the original deep link', async () => {
    await page.fill('#identity', MEMBERS.a.email); await page.fill('#password', TEST_PASSWORD); await page.click('button[type=submit]');
    await page.waitForURL('**/pin**');
    if (SHOOT) await page.screenshot({ path: `${shots}e2e-pin.png` });
    for (const d of '0000') await page.click(`button[aria-label="Angka ${d}"]`);
    await page.getByText('PIN tidak sesuai. Sisa 4 kali percobaan.').waitFor();
    for (const d of MEMBERS.a.pin) await page.click(`button[aria-label="Angka ${d}"]`);
    await page.waitForURL('**/simpanan?tab=setoran');
    assert.equal(await h1(page), 'Simpanan');
  });
  await step('session cookie is HttpOnly and never readable by scripts', async () => {
    const cookies = await ctx.cookies();
    const c = cookies.find((x) => x.name === 'kkisi_member');
    assert.ok(c && c.httpOnly && c.sameSite === 'Lax');
    assert.equal(await page.evaluate(() => document.cookie.includes('kkisi_member')), false);
  });
  await step('member pages are no-store with a strict CSP', async () => {
    const r = await page.request.get(`${B}/beranda`);
    assert.match(r.headers()['cache-control'], /no-store/);
    assert.match(r.headers()['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(r.headers()['x-frame-options'], 'DENY');
  });
  await step('bottom navigation reaches every tab with the right active item', async () => {
    await page.goto(`${B}/beranda`);
    for (const [label, path, title] of [['Favorit', '/favorit', 'Favorit'], ['Transaksi', '/transaksi', 'Transaksi'], ['Saldo', '/saldo', 'Saldo Kredit Toko'], ['Lainnya', '/lainnya', 'Lainnya'], ['Beranda', '/beranda', 'Beranda']]) {
      await page.locator('nav[aria-label="Navigasi utama"]').getByRole('link', { name: label }).click();
      await page.waitForURL(`**${path}`);
      assert.equal((await h1(page))?.trim(), title);
      assert.equal(await page.locator(`nav[aria-label="Navigasi utama"] a[href="${path}"]`).getAttribute('aria-current'), 'page');
    }
  });
  await step('desktop banner keeps the incoming slide visible during a mouse drag', async () => {
    const mobileViewport = page.viewportSize();
    await page.setViewportSize({ width: 1440, height: 900 });
    try {
      await page.goto(`${B}/beranda`);
      await page.getByRole('button', { name: 'Tampilkan slide 3' }).click();
      const viewport = page.locator('.ad-viewport');
      const box = await viewport.boundingBox();
      assert.ok(box);
      await page.mouse.move(box.x + box.width - 30, box.y + 35);
      await page.mouse.down();
      const incoming = viewport.locator('.ad-slide').nth(3);
      let preview;
      try {
        await page.mouse.move(box.x - 30, box.y + 35, { steps: 8 });
        preview = await incoming.evaluate((slide) => ({
          aligned: Math.abs(slide.getBoundingClientRect().left - slide.closest('.ad-viewport').getBoundingClientRect().left) < 1,
          opacity: Array.from(slide.querySelectorAll('.ad-kicker, .ad-title, .ad-sub, .ad-cta, .ad-art'), (part) => getComputedStyle(part).opacity),
        }));
      } finally {
        await page.mouse.up();
      }
      assert.ok(preview.aligned);
      assert.deepEqual(preview.opacity, ['1', '1', '1', '1', '1']);
      await page.waitForFunction(() => document.querySelector('.ad-count')?.textContent === '4/4');
    } finally {
      await page.setViewportSize(mobileViewport);
    }
  });
  await step('home shows real member data, nested navigation and browser back/forward', async () => {
    await page.getByText('NIK 10234').waitFor();
    await page.getByText('Rp4.500.000').waitFor();
    await page.getByText('Angsuran ke-11 Pinjaman Regular').waitFor();
    if (SHOOT) await page.screenshot({ path: `${shots}e2e-beranda.png`, fullPage: true });
    await page.getByText('Rp1 juta').first().waitFor();      // Limit PPOB: limit_ppob, no delivered wallet PPOB this month
    await page.getByText('Rp475.000').first().waitFor();     // SHU 2025 pendapatan
    await page.locator('main a[href="/simpanan"]').first().click();
    await page.waitForURL('**/simpanan');
    await page.getByRole('link', { name: 'Penarikan' }).click();
    await page.waitForURL('**/simpanan?tab=penarikan');
    await page.getByText('Simpanan Sukarela').first().waitFor();
    await page.goBack(); await page.waitForURL('**/beranda');
    await page.goForward(); await page.waitForURL('**/simpanan?tab=penarikan');
    await page.locator('a[aria-label="Kembali ke halaman sebelumnya"]').click();
    await page.waitForURL('**/beranda');
  });
  await step('refresh of a protected deep link keeps the screen', async () => {
    await page.goto(`${B}/pinjaman?tab=pengajuan`);
    await page.reload();
    assert.equal(await h1(page), 'Pinjaman');
    await page.getByText('Kasbon 1x Pot').first().waitFor();
  });
  await step('privacy toggle masks every amount', async () => {
    await page.goto(`${B}/beranda`);
    await page.getByRole('button', { name: 'Sembunyikan saldo' }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Rp4.500.000') && document.body.innerText.includes('••••••'));
    await page.getByRole('button', { name: 'Tampilkan saldo' }).click();
    await page.getByText('Rp4.500.000').first().waitFor();
  });
  await step('historical payroll opens its recorded components and returns keyboard focus', async () => {
    await page.goto(`${B}/potongan`);
    const row = page.getByRole('button', { name: /Lihat rincian potongan payroll/ }).first();
    await row.waitFor({ timeout: 5_000 });
    await row.focus();
    await page.keyboard.press('Enter');
    const detail = page.getByRole('dialog');
    await detail.getByText('Rp1.900.000', { exact: true }).waitFor();
    await detail.getByText('Rp360.000', { exact: true }).waitFor();
    await detail.getByText('Simpanan Sukarela', { exact: true }).waitFor();
    await captureFinancial(page, 'potongan-payroll-detail');
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    assert.equal(await row.evaluate((el) => el === document.activeElement), true);
  });
  await step('payroll action stays available through 12 rows and leaves the last row visible', async () => {
    await page.goto(`${B}/potongan`);
    const firstPosition = await assertDeductionDock(page);
    const historical = page.getByRole('button', { name: /Lihat rincian potongan payroll/ });
    await historical.last().waitFor();
    assert.equal(await historical.count(), 11);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const lastPosition = await assertDeductionDock(page);
    const lastRow = await historical.last().boundingBox();
    assert.equal(firstPosition.y, lastPosition.y);
    assert.ok(lastRow && lastRow.y >= 76 && lastRow.y + lastRow.height < lastPosition.y);
    await captureFinancial(page, 'potongan-payroll-long-history');
    await deductionAction(page).click();
    await page.waitForURL('**/potongan/ajukan');
    await page.locator('a[aria-label="Kembali ke halaman sebelumnya"]').click();
    await page.waitForURL('**/potongan');
    await assertDeductionDock(page);
  });
  await step('savings deduction is a recurring setting, with one action above navigation', async () => {
    await page.goto(`${B}/simpanan?tab=potongan`);
    const action = deductionAction(page);
    const row = page.getByRole('button', { name: 'Lihat rincian potongan Simpanan Sukarela' });
    await row.waitFor({ timeout: 5_000 });
    await assertDeductionDock(page);
    await row.click();
    const detail = page.getByRole('dialog');
    await detail.getByText('Nominal per bulan', { exact: true }).waitFor();
    await detail.getByText('Rp50.000', { exact: true }).waitFor();
    await detail.getByRole('button', { name: 'Kembali', exact: true }).click();
    await detail.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: /Lihat pengajuan perubahan Simpanan Sukarela/ }).click();
    await detail.getByText('MSA-UJI-REQ', { exact: true }).waitFor();
    await detail.getByText('Rp60.000', { exact: true }).waitFor();
    assert.equal(await detail.getByText('Potongan sebelumnya', { exact: true }).count(), 0);
    await detail.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await assertDeductionDock(page);
    await captureFinancial(page, 'simpanan-potongan-action');
    await action.click();
    await page.waitForURL('**/potongan/ajukan?asal=simpanan');
    await page.locator('#new-deduction').focus();
    await page.setViewportSize({ width: 390, height: 490 });
    const formAction = page.locator('button[type=submit][form=deduction-form]');
    const formBox = await formAction.boundingBox();
    assert.ok(formBox && formBox.y + formBox.height <= 490);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('a[aria-label="Kembali ke halaman sebelumnya"]').click();
    await page.waitForURL('**/simpanan?tab=potongan');
    await assertDeductionDock(page);
    await page.getByRole('link', { name: 'Penarikan', exact: true }).click();
    await action.waitFor({ state: 'hidden' });
  });
  await step('withdrawal shows reconciled decisions and distinguishes approval from payout', async () => {
    await page.goto(`${B}/simpanan?tab=penarikan`);
    for (const [reference, status] of [
      ['PNR-UJI-OPEN', 'Menunggu persetujuan'], ['PNR-UJI-POSTING', 'Diproses'], ['PNR-UJI-REJECTED', 'Ditolak'],
      ['PNR-UJI-SHARED', 'Perlu konfirmasi koperasi'], ['PNR-UJI-1', 'Disetujui'],
    ]) {
      const row = page.getByRole('button', { name: new RegExp(`, ${reference}$`) });
      await row.getByText(status, { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: /, PNR-UJI-1$/ }).click();
    const detail = page.getByRole('dialog');
    await detail.getByText('11 Sep 2025', { exact: true }).waitFor();
    await detail.getByText('Disetujui', { exact: true }).waitFor();
    await detail.getByText(/Hubungi koperasi untuk konfirmasi pencairan/).waitFor();
    await captureFinancial(page, 'penarikan-status');
  });
  await step('loan: schedule, application sheet, real simulation, honest submission', async () => {
    await page.goto(`${B}/pinjaman`);
    await page.getByText('10 dari 24').first().waitFor();
    if (SHOOT) await page.screenshot({ path: `${shots}e2e-pinjaman.png`, fullPage: true });
    await page.getByRole('link', { name: 'Ajukan pinjaman' }).click();
    await page.waitForURL('**/pinjaman/ajukan');
    await page.fill('#loan-amount', '25.000.000'); await page.fill('#loan-tenor', '24');
    await page.getByText('Rp1.291.666').waitFor();
    await page.click('button[type=submit][form=loan-form]');
    assert.ok(await page.locator('#purpose-error').textContent());
    await page.fill('#loan-purpose', 'Biaya pendidikan');
    await page.click('button[type=submit][form=loan-form]');
    await page.getByText('Belum ada yang dikirim.').waitFor();
    await page.getByRole('button', { name: 'Mengerti' }).click();
  });
  await step('deduction change validates the Simpanan Wajib rule', async () => {
    await page.goto(`${B}/potongan/ajukan`);
    await page.fill('#new-deduction', '50.000');
    await page.click('button[type=submit][form=deduction-form]');
    await page.getByText(/harus lebih besar dari Rp100\.000/).waitFor();
    await page.fill('#new-deduction', '150.000'); await page.check('#payroll-consent');
    await page.click('button[type=submit][form=deduction-form]');
    await page.getByText('Belum ada yang dikirim.').waitFor();
  });
  await step('catalog search, cart, server-priced checkout', async () => {
    await page.goto(`${B}/belanja`);
    await page.fill('#catalog-search', 'beras');
    await page.waitForURL('**/belanja?q=beras');
    await page.getByRole('button', { name: 'Tambah BERAS UJI 5 KG' }).click();
    await page.getByRole('button', { name: 'Tambah BERAS UJI 5 KG' }).click();
    await page.getByText('2 barang di keranjang').waitFor();
    await page.getByRole('button', { name: 'Checkout', exact: true }).click();
    await page.waitForURL('**/belanja/checkout');
    await page.getByText('sisa Rp4.500.000').waitFor();
    await page.getByText('Rp6.000', { exact: true }).first().waitFor();
    if (SHOOT) await page.screenshot({ path: `${shots}e2e-checkout.png`, fullPage: true });
    await page.getByRole('button', { name: 'Bayar dengan PIN' }).click();
    await page.getByText('Belum ada yang dikirim.').waitFor();
  });
  await step('transaction filters live in the URL', async () => {
    await page.goto(`${B}/transaksi`);
    await page.selectOption('#filter-jenis', 'PPOB');
    await page.waitForURL('**/transaksi?jenis=PPOB');
    await page.getByText('2 transaksi').waitFor();
    await page.reload();
    assert.equal(await page.inputValue('#filter-jenis'), 'PPOB');
    await page.locator('.transaction').first().click();
    await page.getByText('Rincian transaksi').waitFor();
  });
  await step('calendar month selects underlying POS and online dates; credit reconciles separately', async () => {
    await page.goto(`${B}/transaksi`);
    const now = new Date();
    const currentMonth = businessMonth(now).key;
    const previousMonth = businessMonth(now, -1).key;
    const history = page.getByRole('list', { name: 'Riwayat transaksi', exact: true });
    await page.selectOption('#filter-periode', previousMonth);
    await page.waitForURL(`**/transaksi?periode=${previousMonth}`);
    await page.getByRole('button', { name: /SL-UJI-0004/ }).waitFor();
    await history.getByText('ORD-UJI-BOUNDARY', { exact: true }).waitFor();
    assert.equal(await history.getByText('ORD-UJI-0001', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: /SL-UJI-CASH-A/ }).count(), 0);
    await page.goto(`${B}/transaksi?periode=${encodeURIComponent(monthShort(currentMonth))}`);
    await page.getByRole('button', { name: /SL-UJI-CASH-A/ }).waitFor();
    await history.getByText('ORD-UJI-0001', { exact: true }).waitFor();
    assert.equal(await history.getByText('ORD-UJI-BOUNDARY', { exact: true }).count(), 0);
    assert.equal(await page.inputValue('#filter-periode'), currentMonth);
    assert.equal(await page.getByRole('button', { name: /SL-UJI-0004/ }).count(), 0);
    await page.getByText(new RegExp(`^${monthLong(currentMonth)}\\.`)).waitFor();
    await captureFinancial(page, 'transaksi-periode');
    await page.goto(`${B}/transaksi?periode=2026-13`);
    await page.getByText('Filter transaksi tidak valid').waitFor();
    assert.equal(await page.locator('.transaction').count(), 0);
    await page.goto(`${B}/saldo`);
    await page.locator('#main .history-card summary').getByText('Rp550.000', { exact: true }).waitFor();
    await page.locator('#main .credit-card dl').getByText('Rp500.000', { exact: true }).waitFor();
    await page.locator('#main .credit-card .hero-foot').getByText('Retur Rp50.000', { exact: true }).waitFor();
    assert.equal(await page.locator('#main').getByText('Rp28.000', { exact: true }).count(), 0);
    await captureFinancial(page, 'saldo-kredit-bulanan');
  });
  await step('cash history and receipts are member-scoped; recorded returns retain the sale total', async () => {
    await page.goto(`${B}/transaksi`);
    const cash = page.getByRole('button', { name: /SL-UJI-CASH-A/ });
    await cash.getByText(/Tunai/).waitFor();
    await cash.getByText('Ada retur', { exact: true }).waitFor();
    await cash.getByText('Rp28.000', { exact: true }).waitFor();
    const credit = page.getByRole('button', { name: /Kredit/ });
    assert.equal(await credit.count(), 2);
    assert.equal(await page.getByRole('button', { name: /SL-UJI-CASH-(B|CONFLICT|GUEST|DRAFT|ID-ONLY|NON-POS)/ }).count(), 0);
    await cash.click();
    const detail = page.getByRole('dialog');
    await detail.getByText('SL-UJI-CASH-A', { exact: true }).waitFor();
    await detail.getByText('Rp7.000', { exact: true }).waitFor();
    await detail.getByText('BERAS UJI 5 KG', { exact: true }).waitFor();
    assert.equal(await detail.getByText('BARANG STRUK UJI', { exact: true }).count(), 0);
    assert.equal(await detail.getByText('BARANG CABANG LAIN', { exact: true }).count(), 0);
    await captureFinancial(page, 'transaksi-struk-tunai');
    await detail.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.getByRole('button', { name: /SL-UJI-CASH-LEGACY/ }).click();
    await detail.getByText('Belum ada rincian barang pada struk ini.').waitFor();
    const own = await page.request.get(`${B}/api/transaksi/struk/6`);
    assert.equal(own.status(), 200);
    assert.match(own.headers()['cache-control'], /no-store/);
    assert.equal((await page.request.get(`${B}/api/transaksi/struk/7?nik=${MEMBERS.b.nik}`)).status(), 404);
    assert.equal((await page.request.get(`${B}/api/transaksi/struk/8`)).status(), 404);
    assert.equal((await fetch(`${B}/api/transaksi/struk/6`)).status, 401);
  });
  await step('PPOB validates the number and never shows invented prices', async () => {
    await page.goto(`${B}/layanan/pulsa`);
    await page.fill('#service-account', '12345');
    await page.click('button[type=submit][form=service-form]');
    await page.getByText(/diawali 08 atau 62/).first().waitFor();
    await page.fill('#service-account', '0812-3456 7890');
    await page.click('button[type=submit][form=service-form]');
    await page.getByText('Belum ada yang dikirim.').waitFor();
    assert.equal(await page.getByText(/Rp\d/).count(), 0);
  });
  await step('Lainnya: signed member QR (P2) verifies for the session member, FAQ from the database', async () => {
    await page.goto(`${B}/lainnya?buka=qr`);
    await page.getByRole('dialog').getByRole('img', { name: 'QR ID anggota untuk dipindai kasir' }).waitFor();
    await page.getByRole('dialog').getByText(/Berlaku \d+ detik lagi/).waitFor();
    const qr = await (await page.request.get(`${B}/api/qr`)).json();
    assert.match(qr.image, /^data:image\/svg\+xml;base64,/);
    const { parseMemberQrVerifyKeys, verifyMemberQr } = await import('@koperasi/application/member-qr/token');
    const { syntheticQrKeys } = await import('../../integration/stack.mjs');
    const v = verifyMemberQr(parseMemberQrVerifyKeys(syntheticQrKeys().verify), qr.token);
    assert.equal(v.ok, true, 'the POS public key verifies the PWA token');
    assert.equal(v.claims.memberId, 9001, 'the QR names the session member only');
    await page.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.getByRole('button', { name: 'FAQ' }).click();
    await page.getByText('Pertanyaan uji: bagaimana cara melihat simpanan?').waitFor();
  });
  await step('IDOR: member A never sees member B data', async () => {
    for (const p of ['/pinjaman?tab=pengajuan', '/transaksi', '/simpanan']) {
      const html = await (await page.request.get(`${B}${p}`)).text();
      assert.ok(!html.includes('PJ-UJI-0002') && !html.includes('999.000') && !html.includes('7.770.000'), p);
    }
  });
  await step('P2 observability: X-Request-Id on every response, internal metrics with per-query p95 and cache stats', async () => {
    const res = await fetch(`${B}/masuk`);
    assert.match(res.headers.get('x-request-id') ?? '', /^[A-Za-z0-9._-]{8,64}$/);
    const kept = await fetch(`${B}/masuk`, { headers: { 'x-request-id': '0123456789abcdef0123456789abcdef' } });
    assert.equal(kept.headers.get('x-request-id'), '0123456789abcdef0123456789abcdef', 'the nginx id is propagated');
    const m = await (await fetch(`${B}/health?check=metrics`)).json();
    assert.ok(['ok', 'warn', 'critical'].includes(m.status));
    assert.deepEqual(m.checks, { readerDb: 'ok', authDb: 'ok' });
    assert.ok(m.queries.some((q) => q.label === 'select m_anggota' && q.count > 0 && Number.isFinite(q.p95)), 'reader latency is recorded per table');
    assert.ok(m.queries.every((q) => /^[a-z]+ [a-z_0-9]+$/.test(q.label)), 'labels never contain SQL text or values');
    assert.ok(m.caches.some((c) => c.name === 'loan-products'), 'cache statistics are reported');
  });
  await step('readiness health check and server-side mutation feature flag + CSRF enforcement', async () => {
    const ready = await (await fetch(`${B}/health?check=ready`)).json();
    assert.equal(ready.status, 'ok');
    assert.equal(ready.checks.readerDb, 'ok');
    assert.equal(ready.checks.authDb, 'ok');
    assert.equal(ready.features.enableLoanApplication, false);
    const cookie = (await ctx.cookies()).find((x) => x.name === 'kkisi_member');
    const csrfRes = await fetch(`${B}/api/transaksi/ajukan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: `kkisi_member=${cookie.value}` },
      body: JSON.stringify({ kind: 'loan_application', idempotencyKey: 'idem-e2e-test-0001' }),
    });
    assert.equal(csrfRes.status, 403);
    assert.equal((await csrfRes.json()).error, 'CSRF');
    const disabledRes = await fetch(`${B}/api/transaksi/ajukan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: B, cookie: `kkisi_member=${cookie.value}` },
      body: JSON.stringify({ kind: 'loan_application', idempotencyKey: 'idem-e2e-test-0001', productId: 1, amountRp: 5000000, months: 12, purpose: 'Uji' }),
    });
    assert.equal(disabledRes.status, 403);
    assert.equal((await disabledRes.json()).error, 'FEATURE_DISABLED');
  });
  await step('manifest and icons are installable', async () => {
    const m = await (await page.request.get(`${B}/manifest.webmanifest`)).json();
    assert.equal(m.display, 'standalone'); assert.equal(m.start_url, '/beranda?source=pwa'); assert.equal(m.scope, '/');
    assert.ok(m.icons.some((i) => i.src === '/icons/smart-icon-192.png' && i.purpose === 'any'));
    assert.ok(m.icons.some((i) => i.src === '/icons/smart-icon-512.png' && i.purpose === 'any'));
    assert.ok(m.icons.some((i) => i.src === '/icons/smart-maskable-192.png' && i.purpose === 'maskable'));
    assert.ok(m.icons.some((i) => i.src === '/icons/smart-maskable-512.png' && i.purpose === 'maskable'));
    for (const size of ['192x192', '512x512']) assert.ok(m.icons.some((i) => i.sizes === size && i.purpose === 'any') && m.icons.some((i) => i.sizes === size && i.purpose === 'maskable'));
    for (const i of m.icons) assert.equal((await page.request.get(`${B}${i.src}`)).status(), 200);
  });
  await step('install toast badge shows only when installable and stays closed after dismiss', async () => {
    await page.goto(`${B}/beranda`);
    await page.locator('h1, .greeting').first().waitFor();
    // Not always shown when browser has not offered installation
    const hasNativeWebInstall = await page.evaluate(() => typeof Navigator.prototype.install === 'function');
    if (!hasNativeWebInstall) assert.equal(await page.locator('.install-toast').count(), 0);
    // Simulate Chromium beforeinstallprompt event
    await page.evaluate(() => {
      const ev = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: async () => {},
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      window.dispatchEvent(ev);
    });
    await page.locator('.install-toast').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.install-toast-cta').textContent(), 'Install');
    assert.equal(await page.locator('.install-toast-badge').getAttribute('src'), '/icons/smart-icon-192.png');
    await page.getByRole('button', { name: 'Tutup ajakan instal aplikasi' }).click();
    assert.equal(await page.locator('.install-toast').count(), 0);
    // Stays hidden across reload even if beforeinstallprompt fires again during quiet period
    await page.reload();
    await page.evaluate(() => {
      const ev = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: async () => {},
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      window.dispatchEvent(ev);
    });
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.install-toast').count(), 0);
  });
  await step('service worker controls the page; caches hold public assets only', async () => {
    await page.goto(`${B}/beranda`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.goto(`${B}/simpanan`); await page.goto(`${B}/beranda`);
    const keys = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat());
    assert.ok(keys.includes('/offline.html'));
    const bad = keys.filter((k) => !/^\/(_next\/static\/|icons\/|images\/|offline\.html$|manifest\.webmanifest$)/.test(k));
    assert.deepEqual(bad, [], `unexpected cached URLs: ${bad.join(', ')}`);
  });
  await step('offline: navigation shows the offline screen, never stale member data', async () => {
    await ctx.setOffline(true);
    await page.goto(`${B}/pinjaman`).catch(() => {});
    await page.getByText('Kamu sedang offline').first().waitFor();
    assert.equal(await page.getByText('Rp1.240.000').count(), 0);
    if (SHOOT) await page.screenshot({ path: `${shots}e2e-offline.png` });
    await ctx.setOffline(false);
    // The offline page reloads itself when the connection returns: the same URL becomes the live screen again.
    await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Pinjaman', null, { timeout: 15000 });
  });
  await step('responsive: no horizontal overflow at 320/360/390/430 px', async () => {
    for (const [w, hgt] of [[320, 568], [360, 740], [390, 844], [430, 932]]) {
      await page.setViewportSize({ width: w, height: hgt });
      for (const p of ['/beranda', '/simpanan', '/pinjaman', '/saldo', '/transaksi', '/lainnya', '/belanja', '/potongan', '/shu', '/favorit', '/pinjaman/ajukan', '/layanan/token']) {
        await page.goto(`${B}${p}`); await page.locator('h1').first().waitFor(); await page.waitForTimeout(150);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(over <= 0, `${p} overflows by ${over}px at ${w}px`);
        if (SHOOT) await page.screenshot({ path: `${shots}${w}-${p.slice(1).replaceAll('/', '_')}.png`, fullPage: false });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
  });
  await step('every screen has one h1 and every button an accessible name', async () => {
    for (const p of ['/beranda', '/simpanan', '/pinjaman', '/saldo', '/transaksi', '/lainnya', '/belanja', '/potongan', '/shu', '/favorit', '/potongan/ajukan', '/layanan/pdam']) {
      await page.goto(`${B}${p}`); await page.locator('h1').first().waitFor(); await page.waitForTimeout(150);
      assert.equal(await page.locator('h1').count(), 1, `${p} h1 count`);
      const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href]')].filter((el) => !(el.getAttribute('aria-label') || el.textContent?.trim())).length);
      assert.equal(unnamed, 0, `${p} has unnamed controls`);
    }
  });
  if (process.env.E2E_WEBKIT === '1') await step('mobile WebKit: dock, empty payroll, member isolation and receipt retry', async () => {
    const ios = await webkit.launch({ headless: true });
    try {
      const context = await ios.newContext({ ...devices['iPhone 13'], locale: 'id-ID', timezoneId: 'Asia/Jakarta', storageState: await ctx.storageState() });
      const mobile = await context.newPage();
      await mobile.goto(`${B}/potongan`);
      await mobile.addStyleTag({ content: ':root { --safe-bottom: 34px; }' });
      const last = mobile.getByRole('button', { name: /Lihat rincian potongan payroll/ }).last();
      await last.waitFor();
      for (const [width, height] of [[320, 568], [390, 844], [430, 932], [844, 390]]) {
        await mobile.setViewportSize({ width, height });
        await mobile.evaluate(() => window.scrollTo(0, 0));
        await assertDeductionDock(mobile);
        await mobile.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const ctaBox = await assertDeductionDock(mobile);
        const row = await last.boundingBox();
        assert.ok(row && row.y >= 76 && row.y + row.height < ctaBox.y);
        assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      }
      await mobile.setViewportSize({ width: 390, height: 844 });
      await last.tap();
      await mobile.getByRole('dialog').getByText('Rincian potongan payroll').waitFor();
      await captureFinancial(mobile, 'webkit-potongan-detail');
      await context.close();

      const second = await ios.newContext({ ...devices['iPhone 13'], locale: 'id-ID', timezoneId: 'Asia/Jakarta', serviceWorkers: 'block' });
      await second.route('**/api/transaksi/struk/7', (route) => route.fulfill({ status: 503, json: { error: 'UNAVAILABLE' } }), { times: 1 });
      const other = await second.newPage();
      await other.goto(`${B}/potongan`);
      await other.fill('#identity', MEMBERS.b.email);
      await other.fill('#password', TEST_PASSWORD);
      await other.click('button[type=submit]');
      await other.waitForURL('**/pin**');
      for (const digit of MEMBERS.b.pin) await other.getByRole('button', { name: `Angka ${digit}`, exact: true }).tap();
      await other.waitForURL('**/potongan');
      await other.getByText('Belum ada potongan tercatat', { exact: true }).waitFor();
      await assertDeductionDock(other);
      await other.goto(`${B}/transaksi`);
      const cash = other.getByRole('button', { name: /SL-UJI-CASH-B/ });
      await cash.getByText('Selesai', { exact: true }).waitFor();
      assert.equal(await other.getByRole('button', { name: /SL-UJI-CASH-A/ }).count(), 0);
      assert.equal((await other.request.get(`${B}/api/transaksi/struk/6`)).status(), 404);
      await cash.tap();
      const detail = other.getByRole('dialog');
      await detail.getByText('Rincian barang belum dapat dimuat.').waitFor();
      await detail.getByRole('button', { name: 'Coba lagi', exact: true }).tap();
      await detail.getByText('Menampilkan 50 barang pertama dari struk ini.').waitFor();
      await second.close();
    } finally { await ios.close(); }
  });
  await step('logout revokes the session; protected screens redirect again', async () => {
    await page.goto(`${B}/lainnya`);
    await page.getByRole('button', { name: 'Keluar' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keluar', exact: true }).click();
    await page.waitForURL('**/masuk?reason=logged-out');
    await page.goto(`${B}/beranda`);
    assert.match(page.url(), /\/masuk/);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('kkisi:cart')), null, 'cart cleared on logout');
  });
  await step('inactive account is refused with a clear message', async () => {
    await page.goto(`${B}/masuk`);
    await page.fill('#identity', MEMBERS.inactive.nik); await page.fill('#password', TEST_PASSWORD); await page.click('button[type=submit]');
    await page.getByText('Akun ini tidak aktif.', { exact: false }).waitFor();
    // The refusal is a deliberate 403; it is the only expected failed request of the whole run.
    for (let i = consoleErrors.length - 1; i >= 0; i--) if (/403/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
  });
  await step('no unexpected console errors', async () => { assert.equal(consoleErrors.length, 0, JSON.stringify(consoleErrors.map((e) => e.slice(0, 200)))); });
  await ctx.close();
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} E2E steps passed`);
if (failed.length) process.exitCode = 1;
