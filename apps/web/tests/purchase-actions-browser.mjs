// Detail-action browser acceptance for Pembelian against the disposable kkisi_purchase_staging fixture only.
// Flows: return with a lost response, payment, return after payment (supplier credit), cancellation retried with the same key, stale version and a
// correction delta. After each flow the persisted stock is compared with an independent five-source SQL query.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { chromium } from 'playwright';

const origin = new URL(process.env.APP_ORIGIN ?? 'http://127.0.0.1:3578');
const reader = new URL(process.env.DATABASE_URL ?? '');
assert.equal(origin.hostname, '127.0.0.1', 'a disposable local purchase staging instance is required');
assert.equal(reader.hostname, '127.0.0.1', 'the stock check reads the loopback fixture only');
assert.equal(reader.pathname, '/kkisi_purchase_staging', 'the stock check reads the purchase fixture only');
assert.equal(process.env.PURCHASE_BROWSER_MUTATE, '1', 'this suite writes synthetic documents; opt in with PURCHASE_BROWSER_MUTATE=1');
assert.equal(process.env.PURCHASE_WRITE_DATABASE, 'kkisi_purchase_staging');
assert.ok(process.env.PURCHASE_BROWSER_USER && process.env.PURCHASE_BROWSER_PASSWORD, 'provide disposable browser credentials');

const ITEM = 1;
const BARCODE = 'FIX-BC1';
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
const commands = '**/api/purchase/commands';
const screens = process.env.PURCHASE_BROWSER_SCREENSHOTS;
if (screens) await mkdir(screens, { recursive: true });

const db = new PrismaClient({ datasources: { db: { url: reader.href } } });
async function stock() {
  const [row] = await db.$queryRaw`SELECT i.stock,
    (SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
    +(SELECT COALESCE(SUM(d.purchase_qty),0) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id WHERE YEAR(h.purchase_date)>=2025 AND h.purchase_status='Received' AND d.item_id=i.id)
    +(SELECT COALESCE(SUM(d.return_qty),0) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.return_qty),0) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.sales_qty),0) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id WHERE YEAR(h.sales_date)>=2025 AND h.sales_status='Final' AND d.item_id=i.id) AS derived
    FROM db_items i WHERE i.id=${ITEM}`;
  assert.equal(Number(row.derived), row.stock, 'stock cache must equal its five counted sources');
  return row.stock;
}
async function documentState(purchaseId) {
  const [row] = await db.$queryRaw`SELECT h.purchase_status AS status, CAST(h.paid_amount AS DECIMAL(18,2)) AS paid,
    m.version, m.state, (SELECT COUNT(*) FROM nx_purchase_event e WHERE e.purchase_id=h.id) AS events,
    (SELECT COUNT(*) FROM db_purchasereturn r WHERE r.purchase_id=h.id) AS returns
    FROM db_purchase h JOIN nx_purchase_document m ON m.purchase_id=h.id WHERE h.id=${purchaseId}`;
  return { ...row, version: Number(row.version), events: Number(row.events), returns: Number(row.returns), paid: row.paid.toFixed(2) };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 120_000 });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.setDefaultNavigationTimeout(180_000);
  const capture = (name) => screens && page.screenshot({ path: join(screens, `${name}.png`), fullPage: true });
  const login = await context.request.post(new URL('/api/auth/login', origin).href, {
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' }, timeout: 120_000,
    data: { username: process.env.PURCHASE_BROWSER_USER, password: process.env.PURCHASE_BROWSER_PASSWORD },
  });
  assert.equal(login.status(), 200, 'valid staging login');
  const headers = { Origin: origin.origin, 'Content-Type': 'application/json', 'X-CSRF-Token': (await login.json()).csrfToken };
  async function post(command, expected = 200) {
    const response = await context.request.post(new URL('/api/purchase/commands', origin).href, { headers, data: command, timeout: 60_000 });
    const body = await response.json();
    assert.equal(response.status(), expected, `command status ${body?.error}`);
    return body.result;
  }
  const received = (quantity = 3) => post({ operation: 'create', input: {
    commandKey: crypto.randomUUID(), purchaseDate: today, supplierId: 1, referenceNo: `UI-ACTION-${crypto.randomUUID().slice(0, 8)}`,
    status: 'Received', kind: 'Reguler', terms: 'Kredit', dueDate: null, note: '', supplierTaxInvoice: false,
    headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null },
    lines: [{ clientLineId: 'fixture-line', itemId: ITEM, quantity, unitsPerPack: 5, unitPrice: '1000.00',
      discount: { kind: 'fixed', value: '0.00' }, taxId: 1, taxType: 'Inclusive', expiryDate: null }],
  } }, 201);
  const open = async (purchaseId, button) => {
    await page.goto(new URL(`/purchase/${purchaseId}`, origin).href, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: button, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    return dialog;
  };
  const result = {};

  // 1. Receipt is visible to POS through the session-scoped catalog.
  let before = await stock();
  const a = await received();
  assert.equal(await stock(), before + 3);
  const catalog = await context.request.get(new URL(`/api/pos/products?barcode=${BARCODE}`, origin).href);
  result.posCatalogStatus = catalog.status();
  if (catalog.ok()) {
    const listed = JSON.stringify(await catalog.json());
    assert.match(listed, new RegExp(`"stock":${before + 3}\\b`), 'POS catalog shows the received stock');
  }

  // 2. Return with a lost response: recover by status check, never by a new key.
  let panel = await open(a.purchaseId, 'Buat retur');
  await panel.getByLabel('Unit retur', { exact: false }).fill('1');
  await panel.getByLabel('Alasan', { exact: true }).fill('Fixture browser retur satu unit');
  await panel.getByText('Stok berkurang 1 unit', { exact: false }).waitFor();
  await capture('return-preview-1440');
  await page.route(commands, async (route) => {
    const committed = await route.fetch();
    assert.equal(committed.status(), 200, 'return committed before the response was lost');
    await route.abort();
  }, { times: 1 });
  await panel.getByRole('button', { name: 'Simpan retur', exact: true }).click();
  await panel.getByText('Hasil belum terkonfirmasi.', { exact: false }).waitFor();
  await panel.getByRole('button', { name: 'Periksa hasil', exact: true }).click();
  await panel.getByText('Retur tersimpan dan stok telah dikurangi.', { exact: true }).waitFor();
  assert.equal(await stock(), before + 2);
  assert.equal((await documentState(a.purchaseId)).returns, 1, 'one return despite the lost response');
  await panel.getByRole('button', { name: 'Muat rincian terbaru', exact: true }).click();
  panel = await open(a.purchaseId, 'Buat retur');
  await panel.getByText('Sudah diretur 1 · Sisa 2', { exact: false }).waitFor();
  await panel.getByRole('button', { name: 'Tutup', exact: true }).click();

  // 3. Payment on the returned document.
  panel = await open(a.purchaseId, 'Catat pembayaran');
  await panel.getByLabel('Nominal (Rp)', { exact: true }).fill('500');
  await panel.getByLabel('Metode pembayaran', { exact: true }).selectOption('Cash');
  await panel.getByLabel('Alasan', { exact: true }).fill('Fixture browser pembayaran sebagian');
  await capture('payment-1440');
  await panel.getByRole('button', { name: 'Simpan pembayaran', exact: true }).click();
  await panel.getByText('Pembayaran supplier tersimpan.', { exact: true }).waitFor();
  assert.equal((await documentState(a.purchaseId)).paid, '500.00');
  await page.goto(new URL(`/purchase/${a.purchaseId}`, origin).href, { waitUntil: 'domcontentloaded' });
  await page.getByText('Jumlah terbayar tersimpan', { exact: true }).waitFor();
  // D-04/H-05: a paid document may still be returned. Returning the remaining two units drops the total to zero, so
  // the Rp500 already paid becomes supplier credit once, and no refund receivable is raised on the return.
  panel = await open(a.purchaseId, 'Buat retur');
  await panel.getByText('Sudah diretur 1 · Sisa 2', { exact: false }).waitFor();
  await panel.getByLabel('Unit retur', { exact: false }).fill('2');
  await panel.getByLabel('Alasan', { exact: true }).fill('Fixture browser retur setelah dibayar');
  await panel.getByText(/Selisih Rp\s?500 menjadi kredit pemasok\./).waitFor();
  await capture('return-after-payment-1440');
  await panel.getByRole('button', { name: 'Simpan retur', exact: true }).click();
  await panel.getByText('Retur tersimpan dan stok telah dikurangi.', { exact: true }).waitFor();
  assert.equal(await stock(), before, 'the receipt is fully returned');
  const settled = await documentState(a.purchaseId);
  assert.equal(settled.returns, 2);
  assert.equal(settled.paid, '500.00', 'the payment record is preserved, never rewritten');
  const [money] = await db.$queryRaw`SELECT CAST(h.grand_total AS DECIMAL(18,2)) AS total,
    (SELECT CAST(COALESCE(SUM(r.grand_total - r.paid_amount),0) AS DECIMAL(18,2)) FROM db_purchasereturn r WHERE r.purchase_id=h.id) AS refundDue
    FROM db_purchase h WHERE h.id=${a.purchaseId}`;
  assert.equal(money.total.toFixed(2), '0.00', 'the full return nets the purchase total exactly to zero');
  assert.equal(money.refundDue.toFixed(2), '0.00', 'a return is never a second refund claim (H-05)');
  await page.goto(new URL(`/purchase/${a.purchaseId}`, origin).href, { waitUntil: 'domcontentloaded' });
  await page.getByText('Jumlah terbayar tersimpan', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Buat retur', exact: true }).count(), 0, 'nothing is left to return');
  assert.equal(await page.getByRole('link', { name: 'Koreksi pembelian', exact: true }).count(), 0, 'returned documents are not corrected');
  result.returnAndPayment = a.purchaseId;

  // 4. Cancellation whose request failed is retried with the identical body and key.
  before = await stock();
  const b = await received();
  await page.setViewportSize({ width: 390, height: 800 });
  panel = await open(b.purchaseId, 'Batalkan pembelian');
  await panel.getByText('Stok akan berkurang 3 unit.', { exact: false }).waitFor();
  assert.ok(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth), '390 px dialog overflow');
  await panel.getByLabel('Alasan', { exact: true }).fill('Fixture browser pembatalan');
  await capture('cancel-preview-390');
  let failedBody;
  await page.route(commands, async (route) => { failedBody = route.request().postData(); await route.abort(); }, { times: 1 });
  await panel.getByRole('button', { name: 'Konfirmasi pembatalan', exact: true }).click();
  await panel.getByRole('button', { name: 'Periksa hasil', exact: true }).click();
  await page.route(commands, async (route) => {
    assert.equal(route.request().postData(), failedBody, 'same cancellation command and key');
    await route.continue();
  }, { times: 1 });
  await panel.getByRole('button', { name: 'Kirim ulang permintaan yang sama', exact: true }).click();
  await panel.getByText('Pembelian dibatalkan.', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Muat rincian terbaru', exact: true }).click();
  await page.getByText('Posting dibalik', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Batalkan pembelian', exact: true }).count(), 0);
  assert.equal(await stock(), before, 'cancellation reverses the receipt exactly once');
  assert.equal((await documentState(b.purchaseId)).state, 'reversed');
  result.cancelSameKey = b.purchaseId;

  // 5. A stale version keeps the operator's input and changes nothing.
  const c = await received();
  panel = await open(c.purchaseId, 'Buat retur');
  await panel.getByLabel('Unit retur', { exact: false }).fill('1');
  await panel.getByLabel('Alasan', { exact: true }).fill('Fixture versi lama');
  await post({ operation: 'payment', commandKey: crypto.randomUUID(), purchaseId: c.purchaseId, expectedVersion: c.version,
    method: 'Cash', amount: '100', date: today, reason: 'Fixture competing payment', note: '' });
  const staleBefore = await stock();
  await panel.getByRole('button', { name: 'Simpan retur', exact: true }).click();
  await panel.getByText('Pembelian telah berubah.', { exact: false }).waitFor();
  assert.equal(await panel.getByLabel('Alasan', { exact: true }).inputValue(), 'Fixture versi lama');
  assert.equal(await panel.getByRole('link', { name: 'Buka rincian terbaru di tab baru' }).count(), 1);
  assert.equal(await stock(), staleBefore);
  assert.equal((await documentState(c.purchaseId)).returns, 0);
  result.staleVersion = c.purchaseId;

  // 6. Correction 3 → 8 posts only the +5 delta.
  const d = await received();
  const correctionBefore = await stock();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(new URL(`/purchase/${d.purchaseId}`, origin).href, { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: 'Koreksi pembelian', exact: true }).click();
  await page.waitForURL(`**/purchase/${d.purchaseId}/edit`);
  await page.getByRole('spinbutton', { name: /Jumlah unit/ }).fill('8');
  await page.getByLabel('Alasan perubahan', { exact: true }).fill('Fixture browser koreksi selisih 5 unit');
  await page.getByRole('cell', { name: '+5', exact: true }).waitFor();
  await capture('correction-delta-1440');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Simpan koreksi', exact: true }).click();
  await page.waitForURL(`**/purchase/${d.purchaseId}`);
  await page.getByText('Versi 2', { exact: false }).first().waitFor();
  assert.equal(await stock(), correctionBefore + 5);
  assert.equal((await documentState(d.purchaseId)).version, 2);
  result.correction = d.purchaseId;

  await context.close();
  console.log('Purchase detail actions passed in the browser with five-source stock checks:', JSON.stringify(result));
} finally {
  await browser.close();
  await db.$disconnect();
}
