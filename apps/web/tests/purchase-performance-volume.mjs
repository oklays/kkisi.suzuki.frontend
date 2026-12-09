// WS-14 volume benchmark on a disposable clone of the staging copy (kkisi_purchase_perf). Read-only account; prints timings,
// statement plans and row estimates only, never business values. The write-path statements are measured as plain SELECTs
// (the production path adds FOR UPDATE, which cannot make them cheaper); keep them in step with purchase-command-sources.ts.
import assert from 'node:assert/strict';
import { PrismaClient, Prisma } from '@prisma/client';
import { parsePurchaseQuery } from '@koperasi/domain/purchase/history';
import { PrismaPurchaseReadRepository } from '../src/infrastructure/repositories/prisma-purchase-read.repository.ts';

const url = new URL(process.env.PURCHASE_VOLUME_URL ?? '');
assert.equal(url.hostname, '127.0.0.1', 'local clone only');
assert.equal(url.pathname, '/kkisi_purchase_perf', 'the disposable volume clone only');
const state = process.env.PURCHASE_VOLUME_STATE ?? 'unlabelled';
const db = new PrismaClient({ datasources: { db: { url: url.href } } });
const read = new PrismaPurchaseReadRepository(db, false);

const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)];
async function measure(name, action, { warm = 3, samples = 30 } = {}) {
  const first = performance.now(); await action(); const cold = performance.now() - first;
  // Very slow full scans get fewer samples; p99 then equals the maximum and is reported as such.
  const n = cold > 400 ? 10 : samples;
  for (let i = 1; i < warm; i++) await action();
  const ms = [];
  for (let i = 0; i < n; i++) { const at = performance.now(); await action(); ms.push(performance.now() - at); }
  return { name, samples: n, coldMs: +cold.toFixed(1), p50Ms: +quantile(ms, .5).toFixed(2), p95Ms: +quantile(ms, .95).toFixed(2), p99Ms: +quantile(ms, .99).toFixed(2) };
}
async function explain(sql) {
  const rows = await db.$queryRaw(Prisma.sql`EXPLAIN ${sql}`);
  return rows.map((row) => `${row.table}:${row.type}${row.key ? `(${row.key})` : ''}~${row.rows}`).join(' ');
}

const fiveSource = (ids) => Prisma.sql`SELECT item_id, SUM(delta) AS expected FROM (
  SELECT item_id, SUM(qty) AS delta FROM db_stockentry WHERE item_id IN (${Prisma.join(ids)}) AND status=1 GROUP BY item_id
  UNION ALL SELECT d.item_id, SUM(d.purchase_qty) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id
    WHERE d.item_id IN (${Prisma.join(ids)}) AND h.purchase_status='Received' AND h.purchase_date>='2025-01-01' GROUP BY d.item_id
  UNION ALL SELECT d.item_id, SUM(d.return_qty) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id
    WHERE d.item_id IN (${Prisma.join(ids)}) AND h.return_date>='2025-01-01' GROUP BY d.item_id
  UNION ALL SELECT d.item_id, -SUM(d.return_qty) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id
    WHERE d.item_id IN (${Prisma.join(ids)}) AND h.return_date>='2025-01-01' GROUP BY d.item_id
  UNION ALL SELECT d.item_id, -SUM(d.sales_qty) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id
    WHERE d.item_id IN (${Prisma.join(ids)}) AND h.sales_status='Final' AND h.sales_date>='2025-01-01' GROUP BY d.item_id
) movements GROUP BY item_id`;
const projection = (company, ids) => Prisma.sql`SELECT p.id AS productId, i.id AS itemId,
  (SELECT COUNT(*) FROM db_items owner WHERE owner.company_id=p.user_id
    AND CONVERT(owner.custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci=p.code) AS owners
  FROM products p JOIN db_items i ON i.company_id=p.user_id AND CONVERT(i.custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci=p.code
  WHERE p.user_id=${company} AND i.id IN (${Prisma.join(ids)}) AND i.custom_barcode<>'' ORDER BY p.id`;
// Copy of the line query in purchaseReversalChoices (detail-action-data.ts); its nx_* metadata reads are keyed and tiny.
const reversal = (company, purchaseId) => Prisma.sql`SELECT l.id,l.item_id,i.item_name,i.item_code,l.purchase_qty,
  CAST(l.price_per_unit AS DECIMAL(18,2)) AS unit_price, CAST(l.total_cost AS DECIMAL(18,2)) AS total_cost,
  CAST(l.discount_amt AS DECIMAL(18,2)) AS discount, CAST(l.tax_amt AS DECIMAL(18,2)) AS tax
  FROM db_purchaseitems l LEFT JOIN db_items i ON i.id=l.item_id AND i.company_id=l.company_id
  WHERE l.company_id=${company} AND l.purchase_id=${purchaseId} AND l.purchase_status='Received'
  AND l.status=1 AND l.purchase_qty>0 AND l.unit_perpack>0 AND l.purchase_price IS NOT NULL
  ORDER BY l.id LIMIT 201`;

try {
  const [{ company }] = await db.$queryRaw`SELECT company_id AS company FROM db_purchase GROUP BY company_id ORDER BY COUNT(*) DESC LIMIT 1`;
  const [{ last }] = await db.$queryRaw`SELECT DATE_FORMAT(MAX(purchase_date),'%Y-%m-%d') AS last FROM db_purchase WHERE company_id=${company}`;
  const [largest] = await db.$queryRaw`SELECT purchase_id AS id, COUNT(*) AS n FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id
    WHERE h.company_id=${company} GROUP BY purchase_id ORDER BY n DESC LIMIT 1`;
  // The items a busy receipt would touch: the most-sold items of the company (worst case for the five-source check).
  const heavy = (await db.$queryRaw`SELECT d.item_id AS id FROM db_salesitems d JOIN db_items i ON i.id=d.item_id
    WHERE i.company_id=${company} GROUP BY d.item_id ORDER BY COUNT(*) DESC LIMIT 50`).map((row) => Number(row.id));
  const [probe] = await db.$queryRaw`SELECT custom_barcode AS barcode, item_name AS name FROM db_items WHERE id=${heavy[0]}`;
  const [vendor] = await db.$queryRaw`SELECT supplier_name AS name FROM db_suppliers WHERE company_id=${company} AND status=1 ORDER BY id LIMIT 1`;
  const scope = { companyId: Number(company), viewPrices: true };
  const day = new Date(`${last}T05:00:00Z`);
  const month = parsePurchaseQuery(new URLSearchParams({ from: `${last.slice(0, 7)}-01`, to: last }), day);
  const quarter = parsePurchaseQuery(new URLSearchParams({ from: new Date(day.getTime() - 89 * 864e5).toISOString().slice(0, 10), to: last }), day);
  const results = [
    await measure('list: latest month', () => read.list(scope, month)),
    await measure('list: 90 days', () => read.list(scope, quarter)),
    await measure(`detail: largest document (${largest.n} lines)`, () => read.find(Number(company), Number(largest.id), { page: 1, pageSize: 50 })),
    await measure('lookup: exact barcode', () => read.lookups(Number(company), { type: 'product', q: probe.barcode })),
    await measure('lookup: product text', () => read.lookups(Number(company), { type: 'product', q: probe.name.split(' ')[0] })),
    await measure('lookup: supplier text', () => read.lookups(Number(company), { type: 'supplier', q: vendor.name.split(' ')[0] })),
    await measure('write path: five-source check, 1 item', () => db.$queryRaw(fiveSource(heavy.slice(0, 1)))),
    await measure('write path: five-source check, 50 items', () => db.$queryRaw(fiveSource(heavy))),
    await measure('write path: barcode projection, 50 items', () => db.$queryRaw(projection(company, heavy))),
    await measure('write path: reversal choices, largest document', () => db.$queryRaw(reversal(company, Number(largest.id)))),
  ];
  const plans = {
    'five-source, 1 item': await explain(fiveSource(heavy.slice(0, 1))),
    'barcode projection, 50 items': await explain(projection(company, heavy)),
    'reversal choices': await explain(reversal(company, Number(largest.id))),
  };
  const [{ version }] = await db.$queryRaw`SELECT VERSION() AS version`;
  const counts = (await db.$queryRaw`SELECT table_name AS t, table_rows AS n FROM information_schema.tables WHERE table_schema=DATABASE()
    AND table_name IN ('db_salesitems','db_sales','db_purchaseitems','db_purchase','db_items','products','db_stockentry')`).map((row) => `${row.t}~${row.n}`);
  console.log(JSON.stringify({ state, server: version, node: process.version, approxRows: counts, results, plans }, null, 1));
} finally {
  await db.$disconnect();
}
