import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePurchaseQuery, parsePurchaseLookup } from '../../../packages/domain/src/purchase/history.ts';
import { postLoginLanding, tokoCapabilities } from '@koperasi/domain/console/capabilities';
import { handlePurchaseList, handlePurchaseDetail, handlePurchaseLookups, handlePurchasePayments, handlePurchaseReport } from '../src/infrastructure/purchase/read-handlers.ts';
import { PrismaPurchaseReadRepository } from '../src/infrastructure/repositories/prisma-purchase-read.repository.ts';
import { handleLogin } from '../src/infrastructure/auth/handlers/login.ts';
import { makeWorld, makeRequest, cookieOf } from './helpers/auth-fakes.mjs';

// The module release flag defaults off; purchase-module-flag.test.mjs covers the disabled behavior.
process.env.PURCHASE_MODULE_ENABLED = 'true';

const now = new Date('2026-11-30T19:00:00Z');
const query = (value = '') => parsePurchaseQuery(new URLSearchParams(value), now);

test('purchase history validates the whole WIB date, allowable query and maximum offset', () => {
  assert.equal(query().from, '2026-12-01');
  assert.equal(query().to, '2026-12-01');
  assert.equal(query('from=2026-12-01&to=2026-12-09&terms=Kredit&supplierId=7').supplierId, 7);
  for (const bad of ['from=2026-02-29', 'from=2026-12-02', 'page=1&page=2', 'status=unknown', 'page=1002&pageSize=100', 'warehouseId=3']) {
    assert.throws(() => query(bad), { code: 'INVALID_INPUT' });
  }
  assert.throws(() => parsePurchaseLookup(new URLSearchParams('type=product&q=')), { code: 'INVALID_INPUT' });
});

test('purchase capability promotes a manager out of cashier-only landing without adding write permission', () => {
  const capabilities = tokoCapabilities(new Set(['sales_add', 'purchase_view']), false);
  assert.deepEqual([...capabilities], ['toko.pos.checkout', 'toko.purchase.view']);
  assert.equal(postLoginLanding({ capabilities, consoleEnabled: true }), '/console');
});

async function signedIn() {
  const world = makeWorld();
  world.data.permissions = new Set(['4:purchase_view']);
  world.addUser({ id: 4, roleId: 4 });
  const response = await handleLogin(world.services, makeRequest('/api/auth/login', {
    method: 'POST', body: { username: 'kasir', password: 'Pw-Synthetic-1' },
  }));
  return { world, cookie: cookieOf(response) };
}

test('purchase readers authorize current company before invoking any repository', async () => {
  const { world, cookie } = await signedIn();
  const calls = [];
  const repo = {
    list: async (scope) => { calls.push(scope); return { items: [] }; },
    find: async (companyId, id) => { calls.push([companyId, id]); return null; },
    lookups: async (companyId) => { calls.push(companyId); return { type: 'product', items: [] }; },
  };
  const list = (suffix, requestCookie) => handlePurchaseList(world.services, makeRequest('/api/purchase' + suffix, { cookie: requestCookie }), () => repo);
  assert.equal((await list('', undefined)).status, 401);
  assert.equal((await list('?companyId=2', cookie)).status, 400);
  assert.equal((await handlePurchaseDetail(world.services, makeRequest('/api/purchase/91', { cookie }), '91', () => repo)).status, 404);
  assert.equal((await handlePurchasePayments(world.services, makeRequest('/api/purchase/1/payments', { cookie }), '1', () => repo)).status, 403);
  const lookups = () => handlePurchaseLookups(world.services, makeRequest('/api/purchase/lookups?type=product&q=SYN-1', { cookie }), () => repo);
  assert.equal((await lookups()).status, 403);
  world.data.permissions.add('4:purchase_edit');
  assert.equal((await lookups()).status, 200);
  assert.equal((await list('', cookie)).headers.get('cache-control'), 'no-store');
  world.data.permissions.delete('4:purchase_view');
  world.data.permissions.add('4:purchase_report');
  assert.equal((await handlePurchaseReport(world.services, makeRequest('/api/purchase/report', { cookie }), () => repo)).status, 200);
  assert.deepEqual(calls, [[1, 91], 1, { companyId: 1, viewPrices: true }, { companyId: 1, viewPrices: false }]);
});

test('history applies identical scoped predicates to count, summary and page, without multiplying by payments', async () => {
  const queries = [];
  const db = { $queryRaw: async (sql) => {
    queries.push(sql);
    return sql.sql.includes('COUNT(*) AS document_count') ? [
      { document_count: 2n, received_total: '19.50', outstanding_total: '4.25', received_missing: 1n, outstanding_missing: 0n },
    ] : [];
  } };
  let snapshots = 0;
  const repo = new PrismaPurchaseReadRepository({
    ...db,
    $transaction: async (read, options) => {
      snapshots++;
      assert.equal(options.isolationLevel, 'RepeatableRead');
      return read(db);
    },
  });
  const result = await repo.list({ companyId: 17, viewPrices: true }, query('from=2026-11-01&to=2026-12-01&q=SYN_%25&status=Received'));
  assert.equal(result.pagination.total, 2);
  assert.equal(result.summary.receivedTotalSen, null);
  assert.equal(result.summary.outstandingTotalSen, 425);
  assert.equal(queries.length, 2);
  assert.equal(snapshots, 1);
  for (const sql of queries) {
    assert.match(sql.sql, /p\.company_id = \?/);
    assert.match(sql.sql, /p\.purchase_date >= \? AND p\.purchase_date <= \?/);
    assert.doesNotMatch(sql.sql, /db_purchasepayments/);
    assert.ok(sql.values.includes(17) && sql.values.includes('%SYN!_!%%'));
  }
});

test('history keeps deleted masters and missing money distinct from zero and suppresses raw metadata', async () => {
  const db = { $queryRaw: async (sql) => {
    if (sql.sql.includes('FROM db_purchase p')) return [{
      id: 42, purchase_code: 'SYN-42', supplier_id: 7, supplier_name: null, purchase_date: '2026-12-01',
      purchase_status: 'Received', record_status: 1, grand_total: '0.00', paid_amount: null,
      jenis_pembelian: 'Reguler', return_bit: '1',
    }];
    if (sql.sql.includes('AS excess')) return [];
    if (sql.sql.includes('COUNT(*) AS total')) return [{ total: 1n, missing_products: 1n, status_mismatches: 1n, invalid_quantities: 1n }];
    if (sql.sql.includes('FROM db_purchaseitems')) return [{ id: 77, item_id: 90, item_name: null, purchase_qty: 25, unit_perpack: 0, total_cost: null }];
    throw new Error(sql.sql);
  } };
  const result = await new PrismaPurchaseReadRepository(db).find(17, 42, { page: 1, pageSize: 50 });
  assert.equal(result.purchase.supplierName, null);
  assert.equal(result.purchase.grandTotalSen, 0);
  assert.equal(result.purchase.paidSen, null);
  assert.equal(result.lines[0].productName, null);
  assert.equal(result.lines[0].unitsPerPack, null);
  assert.equal(result.lines[0].totalSen, null);
  assert.equal(result.version, null);
  assert.deepEqual(result.allowedActions, ['view']);
  for (const warning of ['SUPPLIER_UNAVAILABLE','PRODUCTS_UNAVAILABLE','LINE_STATUS_MISMATCH','LEGACY_RETURN_TOTAL','POSTING_HISTORY_UNAVAILABLE']) {
    assert.ok(result.warnings.includes(warning), warning);
  }
});
