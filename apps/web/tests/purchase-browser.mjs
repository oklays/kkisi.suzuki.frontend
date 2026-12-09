import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const origin = new URL(process.env.APP_ORIGIN ?? 'http://127.0.0.1:3578');
assert.equal(origin.hostname, '127.0.0.1', 'a disposable local purchase staging instance is required');
assert.ok(process.env.PURCHASE_BROWSER_USER && process.env.PURCHASE_BROWSER_PASSWORD, 'provide disposable browser credentials');
const screenshots = process.env.PURCHASE_BROWSER_SCREENSHOTS;

/** First worksheet of an .xlsx: its local ZIP header sits right before the entry name (fixed 30-byte layout). */
function worksheet(zip) {
  const at = zip.indexOf('xl/worksheets/sheet1.xml');
  assert.ok(at >= 30, 'workbook has a first worksheet');
  const size = zip.readUInt32LE(at - 12), nameLength = zip.readUInt16LE(at - 4), extra = zip.readUInt16LE(at - 2);
  return inflateRawSync(zip.subarray(at + nameLength + extra, at + nameLength + extra + size)).toString();
}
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
  // D-07: the report downloads the whole filtered range as .xlsx through the real snapshot loader, company-scoped.
  const download = page.getByRole('link', { name: 'Unduh Excel' });
  assert.equal(await download.getAttribute('href'), '/api/purchase/report/export?from=2026-12-01&to=2026-12-01&q=SYNTH-HISTORY&sort=newest');
  const workbook = await page.request.get(new URL(await download.getAttribute('href'), origin).href);
  assert.equal(workbook.status(), 200);
  assert.match(workbook.headers()['content-type'], /spreadsheetml\.sheet$/);
  assert.match(workbook.headers()['cache-control'], /no-store/);
  const zipped = await workbook.body();
  assert.equal(zipped.subarray(0, 2).toString(), 'PK');
  const sheet = worksheet(zipped);
  assert.match(sheet, /SYNTH-HISTORY-01/);
  assert.ok(!sheet.includes('SYNTH-HISTORY-02'), 'the second company never appears in the export');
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
    // D-03: discount and charge fields exist only when the finance-approved policy is configured on the server.
    const baseline = process.env.PURCHASE_FINANCIAL_POLICY === 'baseline-v1';
    assert.equal(await page.getByRole('group', { name: 'Diskon dan biaya dokumen' }).count(), baseline ? 1 : 0, 'discount fields follow the policy flag');
    if (baseline) {
      // 3 x Rp1.000 = Rp3.000; 10% line discount -> Rp2.700; Rp200 document discount -> Rp2.500; Rp50 charges -> Rp2.550.
      await page.getByRole('combobox', { name: /^Jenis diskon / }).first().selectOption('percent');
      await page.getByLabel('Diskon baris', { exact: true }).fill('10');
      await page.getByLabel('Diskon dokumen', { exact: true }).fill('200');
      await page.getByLabel('Biaya lain (Rp)', { exact: true }).fill('50');
      const rows = page.locator('dl.purchase-breakdown');
      await rows.getByText(/Rp\s?3\.000/).waitFor();
      await rows.getByText(/−Rp\s?300$/).waitFor();
      await rows.getByText(/−Rp\s?200$/).waitFor();
      await rows.getByText(/Rp\s?50$/).waitFor();
      await page.getByText(/^Rp\s?2\.550$/).first().waitFor();
    }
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
      if (process.env.PURCHASE_FINANCIAL_POLICY === 'baseline-v1') await page.getByText(/^Rp\s?2\.550$/).first().waitFor();
    }
  }

  // 200% browser zoom at 1280 px is a 640 x 475 CSS viewport: content must reflow without horizontal scrolling.
  await page.setViewportSize({ width: 640, height: 475 });
  for (const path of ['/purchase?from=2026-12-01&to=2026-12-01&q=SYNTH-HISTORY', '/purchase/880001', '/purchase/new', '/purchase/report?from=2026-12-01&to=2026-12-01']) {
    await visit(path);
    await page.locator('h1').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} leaks horizontal scroll at 200% zoom`);
    await screenshot(page, `purchase-zoom200-${path.split('?')[0].replaceAll('/', '-').slice(1)}`);
  }
  console.log('Purchase browser passed at 390/768/1280/1440 px and 200% zoom: company scope, list, details, two payment rows, report with .xlsx export, and empty state.' +
    (process.env.PURCHASE_BROWSER_MUTATE === '1' ? ' Synthetic order created using the form and read back with versioned detail.' : '') +
    (process.env.PURCHASE_FINANCIAL_POLICY === 'baseline-v1' ? ' D-03 discounts and charges computed Rp2.550 in the form and on the saved document.' : ''));
} finally {
  await browser.close();
}
