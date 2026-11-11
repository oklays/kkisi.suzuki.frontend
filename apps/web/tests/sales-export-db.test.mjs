import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseSalesExportQuery } from '@koperasi/domain/sales/export';
import { handleSalesExport } from '../src/infrastructure/sales/handlers.ts';
import { PrismaSalesHistoryRepository } from '../src/infrastructure/repositories/prisma-sales-history.repository.ts';
import { handleLogin } from '../src/infrastructure/auth/handlers/login.ts';
import { makeWorld, makeRequest, cookieOf } from './helpers/auth-fakes.mjs';

// Read-only integration against an existing local legacy schema; no seed or reset.
const enabled = process.env.SALES_EXPORT_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(['kkisi_staging', 'kkisi_e2e_legacy'].includes(url.pathname.slice(1)));
}
const db = enabled ? new PrismaClient({ log: [] }) : null;
after(async () => { await db?.$disconnect(); });

test('sales exports execute legacy SQL and return PDF/XLSX attachments for store and all scopes', { skip: !enabled }, async () => {
  const world = makeWorld();
  world.data.permissions = new Set(['1:sales_view']);
  world.addUser({ id: 4, roleId: 1 });
  const login = await handleLogin(world.services, makeRequest('/api/auth/login', {
    method: 'POST', body: { username: 'kasir', password: 'Pw-Synthetic-1' },
  }));
  const cookie = cookieOf(login);
  assert.ok(cookie);
  const repo = new PrismaSalesHistoryRepository(db);
  for (const scope of ['store', 'all']) {
    const params = new URLSearchParams({ format: 'pdf', scope, from: '2026-11-01', to: '2026-11-11' });
    const query = parseSalesExportQuery(params);
    // Surface the SQL error before the HTTP handler sanitizes it.
    const bundle = await repo.exportBundle(1, scope, query, new Date('2026-11-11T00:00:00Z'));
    assert.ok(bundle.stores.length > 0);
    for (const format of ['pdf', 'xlsx']) {
      params.set('format', format);
      const response = await handleSalesExport(world.services,
        makeRequest(`/api/sales/export?${params}`, { cookie }), () => repo);
      assert.equal(response.status, 200, `${scope}/${format}: ${response.status}`);
      assert.match(response.headers.get('content-disposition'), new RegExp(`\\.${format}"$`));
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(0, format === 'pdf' ? 5 : 2).toString(), format === 'pdf' ? '%PDF-' : 'PK');
      assert.equal(Number(response.headers.get('content-length')), bytes.length);
    }
  }
});
