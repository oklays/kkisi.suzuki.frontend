import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { parsePurchaseQuery } from '@koperasi/domain/purchase/history';
import { parsePurchaseCommand } from '@koperasi/application/purchase/commands';
import { PrismaPurchaseReadRepository } from '../src/infrastructure/repositories/prisma-purchase-read.repository.ts';
import { PrismaPurchaseCommandRepository } from '../src/infrastructure/repositories/prisma-purchase-command.repository.ts';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';

const url = new URL(process.env.DATABASE_URL ?? '');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/kkisi_purchase_staging');
assert.equal(process.env.PURCHASE_BENCHMARK, '1', 'Opt in with a dedicated fixture');
const writes = process.env.PURCHASE_BENCHMARK_WRITES === '1';
const readDb = new PrismaClient({ datasources: { db: { url: url.href } }, log: [{ emit: 'event', level: 'query' }] });
const writeDb = writes ? new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } }, log: [{ emit: 'event', level: 'query' }] }) : null;
let queries = 0;
const stockUpdates = [];
readDb.$on('query', () => queries++);
writeDb?.$on('query', (event) => {
  queries++;
  if (event.query.includes('UPDATE db_items SET stock=')) stockUpdates.push(event.duration);
});
const read = new PrismaPurchaseReadRepository(readDb, true);
const today = new Date('2026-12-09T04:00:00Z');
const scope = { companyId: 1, viewPrices: true };
const ctx = { companyId: 1, userId: 1, roleId: 1 };
const query = parsePurchaseQuery(new URLSearchParams({ from: '2026-12-01', to: '2026-12-09' }), today);

function quantile(values, p) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
}

async function measure(operation, samples, warm, action) {
  for (let i = 0; i < warm; i++) await action();
  const ms = [], counts = [];
  for (let i = 0; i < samples; i++) {
    const before = queries, at = performance.now();
    await action();
    ms.push(performance.now() - at);
    counts.push(queries - before);
  }
  return { operation, samples, warm, p50Ms: +quantile(ms, .5).toFixed(2), p95Ms: +quantile(ms, .95).toFixed(2),
    p99Ms: +quantile(ms, .99).toFixed(2), medianStatements: quantile(counts, .5), maxStatements: Math.max(...counts) };
}

try {
  const history = await read.list(scope, query);
  assert.ok(history.items.length);
  const id = history.items[0].id;
  const [item] = await readDb.$queryRaw`SELECT custom_barcode AS barcode, item_name AS name FROM db_items WHERE company_id=1 AND id=1`;
  const [vendor] = await readDb.$queryRaw`SELECT supplier_name AS name FROM db_suppliers WHERE company_id=1 AND id=1`;
  assert.ok(item?.barcode && vendor?.name);
  const results = [
    await measure('history', 50, 10, () => read.list(scope, query)),
    await measure('detail', 50, 10, () => read.find(1, id, { page: 1, pageSize: 50 })),
    await measure('product-text', 50, 10, () => read.lookups(1, { type: 'product', q: item.name.split(' ')[0] })),
    await measure('barcode-exact', 50, 10, () => read.lookups(1, { type: 'product', q: item.barcode })),
    await measure('supplier', 50, 10, () => read.lookups(1, { type: 'supplier', q: vendor.name.split(' ')[0] })),
  ];
  if (writeDb) {
    const writer = new PrismaPurchaseCommandRepository(writeDb);
    const run = (raw) => writer.execute(ctx, parsePurchaseCommand(raw), today);
    function input(overrides = {}, quantity = 2) {
      return {
        commandKey: crypto.randomUUID(), purchaseDate: '2026-12-09', supplierId: 1, referenceNo: 'BENCH-SYNTHETIC',
        status: 'Received', kind: 'Reguler', terms: 'Kredit', dueDate: null, note: '', supplierTaxInvoice: false,
        lines: [{ clientLineId: 'fixture-line', itemId: 1, quantity, unitsPerPack: 5, unitPrice: '1000.00',
          discount: { kind: 'fixed', value: '0.00' }, taxId: 1, taxType: 'Inclusive', expiryDate: null }],
        headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null }, ...overrides,
      };
    }
    const create = () => run({ operation: 'create', input: input() });
    const sampleCount = 20, warm = 5;
    results.push(await measure('create and receive', sampleCount, warm, create));
    results.push(await measure('receive 50 lines for one item', sampleCount, warm, () => {
      const order = input();
      return run({ operation: 'create', input: { ...order, lines: Array.from({ length: 50 }, (_, index) => ({
        ...order.lines[0], clientLineId: 'fixture-' + index,
      })) } });
    }));
    results.push(await measure('two concurrent receipts', sampleCount, warm, () => Promise.all([create(), create()])));
    for (const op of ['correct', 'return', 'payment']) {
      const jobs = [];
      for (let i = 0; i < sampleCount + warm; i++) {
        const doc = await create();
        const [line] = await readDb.$queryRaw`SELECT id FROM db_purchaseitems WHERE purchase_id=${doc.purchaseId}`;
        const commandKey = crypto.randomUUID();
        const common = { purchaseId: doc.purchaseId, reason: 'Synthetic benchmark' };
        const revision = { ...common, commandKey, expectedVersion: doc.version, date: '2026-12-09' };
        jobs.push(op === 'correct' ? { operation: op, ...common, input: input({ expectedVersion: doc.version }, 3) }
          : op === 'return' ? { operation: op, ...revision, lines: [{ lineId: line.id, quantity: 1 }] }
          : { operation: op, ...revision, amount: '10.00', method: 'Cash', note: '' });
      }
      results.push(await measure(op, sampleCount, warm, () => run(jobs.shift())));
    }
  }
  console.log(JSON.stringify({ scope: 'local isolated repositories, no HTTP/auth timing', writes, results, stockUpdateStatements: stockUpdates.length, stockUpdateDriverDurationP95Ms: stockUpdates.length ? quantile(stockUpdates, .95) : null }, null, 2));
} finally {
  await Promise.all([readDb.$disconnect(), writeDb?.$disconnect()]);
}
