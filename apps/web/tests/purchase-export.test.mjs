import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { purchaseReportRows, purchaseReportWorkbook, senDecimal, PURCHASE_EXPORT_MAX_ROWS } from '@koperasi/application/purchase/report-export';
import { handlePurchaseReportExport } from '../src/infrastructure/purchase/report-export.ts';
import { handleLogin } from '../src/infrastructure/auth/handlers/login.ts';
import { makeWorld, makeRequest, cookieOf } from './helpers/auth-fakes.mjs';

process.env.PURCHASE_MODULE_ENABLED = 'true';

const item = (overrides = {}) => ({
  id: 1, code: 'PB-0001', reference: 'INV-9', date: '2026-12-01', status: 'Received', supplierId: 3, supplierName: 'Supplier Tiga',
  supplierCode: 'SUP-3', kind: 'Reguler', terms: 'Kredit', dueDate: null, paymentStatus: 'Partial', recordStatus: 1,
  productCount: 1, lineCount: 1, baseQuantity: 5, grandTotalSen: 1_234_567, paidSen: 34_567, warnings: [], ...overrides,
});

function sheetXml(bytes) {
  const buf = Buffer.from(bytes);
  let offset = 0;
  while (buf.readUInt32LE(offset) === 0x04034b50) {
    const size = buf.readUInt32LE(offset + 18), nameLength = buf.readUInt16LE(offset + 26), extra = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLength).toString();
    const start = offset + 30 + nameLength + extra;
    if (name === 'xl/worksheets/sheet1.xml') return inflateRawSync(buf.subarray(start, start + size)).toString();
    offset = start + size;
  }
  throw new Error('sheet1 missing');
}

test('exact rupiah cells come from integer sen, including supplier credit as a negative balance', () => {
  assert.deepEqual(senDecimal(1_234_567), { decimal: '12345.67' });
  assert.deepEqual(senDecimal(-5), { decimal: '-0.05' });
  assert.equal(senDecimal(null), null);
  assert.throws(() => senDecimal(0.5), RangeError);
  const [header, row] = purchaseReportRows([item({ grandTotalSen: 100_000, paidSen: 150_000, paymentStatus: 'Paid' })], { pricesVisible: true, storeName: 'Cabang' });
  assert.equal(header.length, row.length);
  assert.deepEqual(row.slice(-4), [{ decimal: '1000.00' }, { decimal: '1500.00' }, { decimal: '-500.00' }, null]);
});

test('without purchase_view the export carries no money columns at all', () => {
  const [header, row] = purchaseReportRows([item()], { pricesVisible: false, storeName: 'Cabang' });
  assert.ok(!header.some((cell) => /Rp/.test(String(cell))));
  assert.ok(!row.some((cell) => cell && typeof cell === 'object'));
  assert.equal(header.length, row.length);
});

test('supplier and reference text cannot become spreadsheet formulas', () => {
  const hostile = item({ supplierName: '=HYPERLINK("http://x","klik")', reference: '+SUM(A1)', supplierCode: '@cmd', code: '-1+1',
    warnings: ['LEGACY_RETURN_TOTAL', 'MONEY_UNAVAILABLE'], grandTotalSen: null });
  const xml = sheetXml(purchaseReportWorkbook([hostile], { pricesVisible: true, storeName: '\tCabang' }));
  assert.ok(!/<f>/.test(xml), 'no formula elements');
  // The guard prefixes an apostrophe, which the writer stores XML-escaped.
  for (const text of ['=HYPERLINK(&quot;', '+SUM(A1)', '@cmd', '-1+1', '\tCabang']) assert.ok(xml.includes(`&apos;${text}`), text);
  assert.match(xml, /Total sudah dikurangi retur; Nilai tidak lengkap/);
  assert.match(xml, /<c r="M2" s="3" t="n"><v>345.67<\/v>/, 'paid stays numeric when the total is missing');
  assert.ok(!xml.includes('<c r="L2"'), 'a missing total is an empty cell, not zero');
});

async function signedIn(permissions) {
  const world = makeWorld();
  world.data.permissions = new Set(permissions.map((name) => `4:${name}`));
  world.addUser({ id: 4, roleId: 4 });
  const response = await handleLogin(world.services, makeRequest('/api/auth/login', { method: 'POST', body: { username: 'kasir', password: 'Pw-Synthetic-1' } }));
  return { world, cookie: cookieOf(response) };
}

test('the export uses the report permission, the session company and the report filters only', async () => {
  const { world, cookie } = await signedIn(['purchase_report']);
  const calls = [];
  const load = async (scope, query) => { calls.push({ scope, query }); return [item()]; };
  const get = (suffix, signed = true) => handlePurchaseReportExport(world.services, makeRequest(`/api/purchase/report/export${suffix}`, { cookie: signed ? cookie : undefined }), load);
  assert.equal((await get('', false)).status, 401);
  assert.equal((await get('?page=2')).status, 400, 'an export always covers the whole filtered range');
  assert.equal((await get('?companyId=2')).status, 400);
  assert.equal((await get('?sort=total')).status, 403, 'sorting by money needs purchase_view');
  const ok = await get('?from=2026-12-01&to=2026-12-09&terms=Kredit');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(ok.headers.get('content-disposition'), 'attachment; filename="pembelian-2026-12-01-2026-12-09.xlsx"');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await ok.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.deepEqual(calls.map((call) => call.scope), [{ companyId: 1, viewPrices: false }]);
  assert.equal(calls[0].query.terms, 'Kredit');
  world.data.permissions.delete('4:purchase_report');
  assert.equal((await get('')).status, 403);
});

test('an export over the cap is refused with a narrowing hint instead of a partial file', async () => {
  const { world, cookie } = await signedIn(['purchase_report', 'purchase_view']);
  const response = await handlePurchaseReportExport(world.services, makeRequest('/api/purchase/report/export', { cookie }), async () => null);
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'EXPORT_TOO_LARGE', maxRows: PURCHASE_EXPORT_MAX_ROWS });
});
