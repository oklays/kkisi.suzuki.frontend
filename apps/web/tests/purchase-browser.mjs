import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const origin = new URL(process.env.APP_ORIGIN ?? 'http://127.0.0.1:3578');
assert.equal(origin.hostname, '127.0.0.1', 'a disposable local purchase staging instance is required');
assert.ok(process.env.PURCHASE_BROWSER_USER && process.env.PURCHASE_BROWSER_PASSWORD, 'provide disposable browser credentials');
const screenshots = process.env.PURCHASE_BROWSER_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 120_000 });

async function screenshot(page, name) {
  if (screenshots) {
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    const viewport = page.viewportSize();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (height > viewport.height) await page.setViewportSize({ ...viewport, height: height + 24 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(screenshots, `${name}.png`) });
    if (height > viewport.height) await page.setViewportSize(viewport);
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(90_000);
  page.setDefaultNavigationTimeout(180_000);
  const visit = (path) => page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded' });
  const login = await page.request.post(new URL('/api/auth/login', origin).href, {
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' }, timeout: 120_000,
    data: { username: process.env.PURCHASE_BROWSER_USER, password: process.env.PURCHASE_BROWSER_PASSWORD },
  });
  assert.equal(login.status(), 200, 'valid staging login');
  await visit('/purchase?from=2026-12-01&to=2026-12-01&q=SYNTH-HISTORY');
  await page.getByRole('heading', { name: 'Pembelian', exact: true }).waitFor();
  await page.getByRole('link', { name: 'SYNTH-HISTORY-01' }).waitFor();
  assert.equal(await page.getByText('SYNTH-HISTORY-02', { exact: true }).count(), 0, 'the second company never appears');
  for (const variant of ['invoice', 'rr', 'surat-jalan']) {
    const doc = await page.request.get(new URL(`/api/purchase/880001/documents?variant=${variant}`, origin).href);
    assert.equal(doc.status(), 200);
    assert.match(doc.headers()['content-type'], /^application\/pdf/);
    assert.match(doc.headers()['cache-control'], /no-store/);
    assert.equal((await doc.body()).subarray(0,5).toString(), '%PDF-');
  }
  const foreignPrint = await page.request.get(new URL('/api/purchase/880002/documents?variant=invoice', origin).href);
  assert.equal(foreignPrint.status(), 404);
  for (const width of [390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `purchase page leaks horizontal scroll at ${width}px`);
    await screenshot(page, `purchase-list-${width}`);
  }
  await page.getByRole('link', { name: 'SYNTH-HISTORY-01' }).click();
  await page.getByRole('heading', { name: 'SYNTH-HISTORY-01', exact: true }).waitFor();
  await page.getByText('Riwayat posting terperinci belum tersedia.', { exact: true }).waitFor();
  await page.getByText('Produk #890078 tidak tersedia', { exact: true }).waitFor();
  await screenshot(page, 'purchase-detail-1440');
  await page.getByRole('link', { name: 'Riwayat pembayaran' }).click();
  await page.getByText('Rp100', { exact: true }).waitFor();
  await page.getByText('Rp200', { exact: true }).waitFor();
  await visit('/purchase/report?from=2026-12-01&to=2026-12-01&q=SYNTH-HISTORY');
  await page.getByRole('heading', { name: 'Laporan Pembelian', exact: true }).waitFor();
  await page.getByRole('link', { name: 'SYNTH-HISTORY-01' }).waitFor();
  await visit('/purchase?from=2026-12-01&to=2026-12-01&q=SYNTH-DOES-NOT-EXIST');
  await page.getByRole('heading', { name: 'Belum ada pembelian untuk filter ini' }).waitFor();

  const mutate = process.env.PURCHASE_BROWSER_MUTATE === '1';
  if (mutate || screenshots) {
    assert.equal(process.env.PURCHASE_WRITE_DATABASE, 'kkisi_purchase_staging');
    await page.setViewportSize({ width: 390, height: 950 });
    await page.getByRole('link', { name: 'Buat Pembelian' }).click();
    await page.getByRole('heading', { name: 'Buat Pembelian' }).waitFor();
    const supplier = page.getByRole('combobox', { name: 'Cari nama atau kode supplier' });
    await supplier.fill('SUP-FIX1');
    await page.getByRole('option', { name: /Synthetic Supplier 1/ }).waitFor();
    await supplier.press('Enter');
    const product = page.getByRole('combobox', { name: 'Cari nama, SKU, kode, atau scan barcode' });
    await product.fill('FIX-BC1');
    await product.press('Enter');
    await page.getByLabel('Qty', { exact: true }).fill('3');
    await page.getByLabel('Referensi supplier').fill('SYNTH-BROWSER-ORDER');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'create form fits 390px');
    await screenshot(page, 'purchase-create-390');
    if (mutate) {
      const saved = page.waitForResponse((res) => res.url().endsWith('/api/purchase/commands') && res.request().method() === 'POST');
      await page.getByRole('button', { name: 'Simpan sebagai Dipesan' }).click();
      const response = await saved;
      const body = await response.json();
      assert.equal(response.status(), 201, JSON.stringify(body));
      assert.equal(body.result.posting, 'not-posted');
      await page.getByRole('link', { name: 'Buka rincian' }).click();
      await page.getByRole('heading', { name: body.result.code }).waitFor();
      await page.getByText('Stok belum diposting', { exact: true }).waitFor();
      await page.getByText('SYNTH-BROWSER-ORDER', { exact: true }).waitFor();
    }
  }
  console.log('Purchase browser passed at 390/768/1280/1440 px: company scope, list, details, two payment rows, report, and empty state.' +
    (process.env.PURCHASE_BROWSER_MUTATE === '1' ? ' Synthetic order created using the form and read back with versioned detail.' : ''));
} finally {
  await browser.close();
}
