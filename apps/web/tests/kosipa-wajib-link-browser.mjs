import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

// Link Simpanan Wajib in the Unified Console, against the ISOLATED synthetic stack (app server on :3230 from THIS checkout, MEMBER_APP_ORIGIN
// set in apps/web/.env.kosipa-fa01). Seeds 30 synthetic active members (ids 9800-9829) and removes them afterwards. No WhatsApp tab is opened.
//   node --experimental-strip-types tests/kosipa-wajib-link-browser.mjs     (from apps/web)
const stack = await import('../../../integration/kosipa-full-access/local-stack.mjs');
const config = await stack.loadConfig();
const accounts = JSON.parse(readFileSync(new URL('../../../.local/kosipa-fa01/accounts.json', import.meta.url), 'utf8'));
const env = Object.fromEntries(readFileSync(new URL('../.env.kosipa-fa01', import.meta.url), 'utf8').split('\n').map((l) => /^([A-Z_0-9]+)="(.*)"$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const base = `http://127.0.0.1:${stack.APP_PORT}`;
const output = process.env.KFA_SCREENSHOTS || '/private/tmp/kfa01-browser';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
await mkdir(output, { recursive: true });
const root = await stack.rootConnection(config);
const q = async (sql, params = []) => (await root.query(sql, params))[0];
const PAGE = `${base}/console/kosipa/simpanan/link-wajib`;
const IDS = Array.from({ length: 30 }, (_, i) => 9800 + i);
const errors = [];

async function seed() {
  await q('DELETE FROM kkisi_kfa_synthetic.m_anggota WHERE id BETWEEN 9800 AND 9829');
  await q('CREATE TEMPORARY TABLE wl_seed AS SELECT * FROM kkisi_kfa_synthetic.m_anggota WHERE id = 9101');
  for (const [i, id] of IDS.entries()) {
    const phone = i % 3 === 0 ? null : i % 3 === 1 ? `0812-3456-${String(7000 + i)}` : `021 888 ${String(100 + i)}`;
    await q(`UPDATE wl_seed SET id = ?, nik_kar = ?, nama_kar = ?, kd_group = 'ANGGOTA', status_anggota = 'AKTIVE', status_pot_wajib = 1, bagian = ?, lokasi = 'SYNTH Tambun', no_telp = ?`,
      [id, `SKFAWL${String(i).padStart(2, '0')}`, `SYNTH Wajib ${String(i).padStart(2, '0')}`, i % 2 ? 'SYNTH Gudang' : 'SYNTH Produksi', phone]);
    await q('INSERT INTO kkisi_kfa_synthetic.m_anggota SELECT * FROM wl_seed');
  }
  await q('DROP TEMPORARY TABLE wl_seed');
}
const cleanup = () => q('DELETE FROM kkisi_kfa_synthetic.m_anggota WHERE id BETWEEN 9800 AND 9829');

const browser = await chromium.launch({ headless: true });
async function session(name, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|422|503)|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await p.goto(`${base}/login`);
  await p.getByLabel('Username').fill(accounts[name].username); await p.getByLabel('Password').fill(accounts[name].password);
  await p.getByRole('button', { name: 'Masuk', exact: true }).click();
  await p.waitForURL(/\/console/);
  return { context, page: p };
}
const shot = (p, name) => p.screenshot({ path: `${output}/wajib-link-${name}.png`, fullPage: true });
async function noOverflow(p, label) {
  for (const width of [375, 768, 1440]) {
    await p.setViewportSize({ width, height: 860 });
    let o = 0; for (let i = 0; i < 10; i++) { o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o <= 0) break; await p.waitForTimeout(50); }
    assert.ok(o <= 0, `${label}: overflow ${o}px at ${width}`);
    await shot(p, `${label}-${width}`);
  }
}
const step = async (name, fn) => { await fn(); console.log(`ok   ${name}`); };
const summary = (p) => p.getByTestId('wl-summary').innerText();
async function filterSeeded(p) {
  await p.getByLabel('Nama atau NIK').fill('SYNTH Wajib');
  await p.getByRole('button', { name: 'Terapkan' }).click();
  await p.locator('.wl-table tbody tr').first().waitFor();
}

try {
  await seed();
  const { context, page } = await session('admin');

  await step('menu and page: shared link, copy feedback, editable message with preview', async () => {
    await page.goto(PAGE);
    await page.getByRole('heading', { name: 'Link Simpanan Wajib' }).waitFor();
    assert.ok(await page.locator('nav').getByRole('link', { name: 'Link Simpanan Wajib' }).count() > 0, 'sidebar entry');
    assert.equal(await page.getByTestId('wl-link').inputValue(), `${env.MEMBER_APP_ORIGIN}/simpanan-wajib`);
    await page.getByRole('button', { name: 'Salin link' }).click();
    await page.getByText('Link disalin ke papan klip.').waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${env.MEMBER_APP_ORIGIN}/simpanan-wajib`);
    const wa = await page.getByRole('link', { name: 'Kirim via WhatsApp' }).getAttribute('href');
    assert.match(wa, /^https:\/\/wa\.me\/\?text=/); assert.ok(decodeURIComponent(wa.split('text=')[1]).includes(`${env.MEMBER_APP_ORIGIN}/simpanan-wajib`));
    await page.getByLabel(/Teks pesan/).fill('Halo anggota, silakan buka {link}');
    assert.equal(await page.getByTestId('wl-preview').innerText(), `Halo anggota, silakan buka ${env.MEMBER_APP_ORIGIN}/simpanan-wajib`);
  });

  for (const width of [1440, 375]) {
    await step(`selection at ${width}px: page header (indeterminate), all filter results with an exclusion, cancel`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(PAGE); await filterSeeded(page);
      const header = page.getByTestId('wl-select-page');
      const rows = page.locator('.wl-table tbody input[type="checkbox"]');
      await rows.nth(0).check();
      assert.equal(await header.evaluate((el) => el.indeterminate), true, 'one row -> indeterminate');
      assert.match(await summary(page), /^1 anggota dipilih/);
      await header.check();
      assert.equal(await header.evaluate((el) => el.indeterminate), false);
      assert.match(await summary(page), /^25 anggota dipilih/);
      await page.getByTestId('wl-select-filtered').click();
      assert.match(await summary(page), /^30 anggota dipilih, 10 punya nomor WA valid, 20 dilewati/);
      await rows.nth(1).uncheck();
      assert.match(await summary(page), /^29 anggota dipilih/);
      await page.getByRole('button', { name: 'Batalkan pilihan' }).click();
      assert.equal(await summary(page), 'Belum ada anggota dipilih.');
      await shot(page, `selection-${width}`);
    });
  }

  await step('queue: invalid numbers skipped automatically with a reason, one wa.me at a time, progress announced', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(PAGE); await filterSeeded(page);
    await page.getByTestId('wl-select-filtered').click();
    await page.getByRole('button', { name: 'Mulai kirim via WhatsApp' }).click();
    const next = page.getByTestId('wl-send-next');
    await next.waitFor();
    const href = await next.getAttribute('href');
    assert.match(href, /^https:\/\/wa\.me\/628\d{8,11}\?text=/, 'one member, normalised number');
    assert.match(await page.getByTestId('wl-progress').innerText(), /^1\/30 · 0 terkirim · 1 dilewati/, 'the first (no number) was skipped automatically');
    await page.getByRole('button', { name: 'Lewati' }).click();
    // Admin skips #2; #3 (invalid) and #4 (empty) are then skipped automatically: 4 of 30 done, the 5th member is current.
    await page.getByTestId('wl-progress').filter({ hasText: /^4\/30 · 0 terkirim · 4 dilewati/ }).waitFor();
    await page.getByText(/Anggota dilewati \(/).click();
    await page.getByText(/Nomor WhatsApp belum tercatat di data anggota/).first().waitFor();
    await page.getByText(/bukan nomor HP Indonesia yang valid/).first().waitFor();
    assert.equal(context.pages().length, 1, 'no extra tab was opened');
    await page.reload(); await page.getByRole('button', { name: 'Lanjutkan antrian' }).click();
    await page.getByTestId('wl-send-next').waitFor();
    assert.match(await page.getByTestId('wl-progress').innerText(), /^4\/30/, 'the queue resumes after a refresh where it stopped');
    await page.getByRole('button', { name: 'Hentikan antrian' }).click();
    await noOverflow(page, 'workbench');
  });

  await step('an account without KOSIPA savings view sees neither the menu nor the workbench', async () => {
    const other = await session('unlinked');
    assert.equal(await other.page.locator('nav').getByRole('link', { name: 'Link Simpanan Wajib' }).count(), 0);
    await other.page.goto(PAGE);
    assert.equal(await other.page.getByTestId('wl-link').count(), 0);
    await other.context.close();
  });
  await context.close();
  assert.deepEqual(errors, []);
  console.log('PASS kosipa-wajib-link-browser');
} finally {
  await cleanup().catch(() => undefined);
  await browser.close(); await root.end();
}
