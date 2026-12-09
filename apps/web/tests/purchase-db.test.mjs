import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseCheckout } from '@koperasi/domain/pos/sale';
import { PrismaPosRepository } from '../src/infrastructure/repositories/prisma-pos.repository.ts';
import { parsePurchaseCommand } from '@koperasi/application/purchase/commands';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';
import { PrismaPurchaseCommandRepository } from '../src/infrastructure/repositories/prisma-purchase-command.repository.ts';

const enabled = process.env.PURCHASE_DB_TESTS === '1';
const today = new Date('2026-12-09T04:00:00Z');
const ctx = { companyId: 1, userId: 1, roleId: 1 };
const line = { clientLineId: 'first', itemId: 1, quantity: 25, unitsPerPack: 5, unitPrice: '1000.00', discount: { kind: 'fixed', value: '0.00' }, taxId: 1, taxType: 'Inclusive', expiryDate: null };
const key = () => crypto.randomUUID();
function input(overrides = {}) {
  return {
    commandKey: key(), purchaseDate: '2026-12-09', supplierId: 1, referenceNo: 'FIXTURE', status: 'Received',
    kind: 'Reguler', terms: 'Cash', dueDate: null, note: '', supplierTaxInvoice: false,
    lines: [line], headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null },
    ...overrides,
  };
}

test('purchase transaction preserves the counted stock sources, rollback, replay and revision', { skip: !enabled }, async () => {
  const url = validatePurchaseWriteConfig();
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const repo = new PrismaPurchaseCommandRepository(db);
    const run = async (command) => repo.execute(ctx, parsePurchaseCommand(command), today);
    const get = async () => {
      const [row] = await db.$queryRaw`SELECT i.stock,
        (SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
        +(SELECT COALESCE(SUM(d.purchase_qty),0) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id WHERE h.purchase_date >= '2025-01-01' AND h.purchase_status='Received' AND d.item_id=i.id)
        +(SELECT COALESCE(SUM(d.return_qty),0) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id WHERE h.return_date >= '2025-01-01' AND d.item_id=i.id)
        -(SELECT COALESCE(SUM(d.return_qty),0) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id WHERE h.return_date >= '2025-01-01' AND d.item_id=i.id)
        -(SELECT COALESCE(SUM(d.sales_qty),0) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id WHERE h.sales_date >= '2025-01-01' AND h.sales_status='Final' AND d.item_id=i.id) AS derived
        FROM db_items i WHERE i.id=1`;
      assert.ok(row);
      assert.equal(Number(row.derived), row.stock);
      return row.stock;
    };
    const base = await get();
    await assert.rejects(run({ operation: 'create', input: input({ lines: [{ ...line, itemId: 3 }] }) }), /ITEM_LOCKED/);
    const drifted = input({ lines: [{ ...line, itemId: 4 }] });
    await assert.rejects(run({ operation: 'create', input: drifted }), /HISTORICAL_RECONCILIATION_REQUIRED/);
    assert.equal((await db.$queryRaw`SELECT stock FROM db_items WHERE id=4`)[0].stock, 101);
    assert.equal(await repo.result(ctx, drifted.commandKey), null);
    await assert.rejects(repo.execute({ ...ctx, userId: 2147483600 }, parsePurchaseCommand({ operation: 'create', input: input() }), today), /FORBIDDEN/);
    const pending = await run({ operation: 'create', input: input({ status: 'Pending' }) });
    assert.equal(pending.posting, 'not-posted');
    assert.equal(await get(), base);
    await assert.rejects(run({ operation: 'create', input: input({ lines: [] }) }), /INVALID_INPUT/);
    for (const itemId of [2, 87654321]) {
      await assert.rejects(run({ operation: 'create', input: input({ lines: [{ ...line, itemId }] }) }), /ITEM_UNAVAILABLE/);
    }
    const doc = await run({ operation: 'create', input: input({ status: 'Ordered' }) });
    assert.equal(await get(), base);
    const receive = { operation: 'receive', purchaseId: doc.purchaseId, reason: 'fixture delivery', input: input({ expectedVersion: doc.version }) };
    const responses = await Promise.all([run(receive), run(receive)]);
    const received = responses.find((result) => !result.replayed);
    assert.equal(responses.filter((result) => result.replayed).length, 1);
    assert.equal(await get(), base + 25);
    assert.equal((await repo.result(ctx, receive.input.commandKey)).result.purchaseId, doc.purchaseId);
    await assert.rejects(run({ ...receive, input: { ...receive.input, note: 'different' } }), /KEY_CONFLICT/);
    const correction = { operation: 'correct', purchaseId: doc.purchaseId, reason: 'fixture correction', input: input({ expectedVersion: received.version, lines: [{ ...line, quantity: 30 }] }) };
    const next = await run(correction);
    assert.equal(await get(), base + 30);
    await assert.rejects(run({ ...correction, input: { ...correction.input, commandKey: key() } }), /VERSION_CONFLICT/);
    const [savedLine] = await db.$queryRaw`SELECT id FROM db_purchaseitems WHERE purchase_id=${doc.purchaseId}`;
    const ret = { operation: 'return', purchaseId: doc.purchaseId, commandKey: key(), expectedVersion: next.version, reason: 'fixture four units', date: '2026-12-09', lines: [{ lineId: savedLine.id, quantity: 4 }] };
    const returned = await run(ret);
    assert.equal(await get(), base + 26);
    assert.equal((await run(ret)).replayed, true);
    await assert.rejects(run({ ...ret, expectedVersion: returned.version, commandKey: key(), lines: [{ lineId: savedLine.id, quantity: 27 }] }), /RETURN_QUANTITY_EXCEEDED/);
    const measure = async () => (await db.$queryRaw`SELECT
      (SELECT COUNT(*) FROM db_purchase) AS headers,
      (SELECT COUNT(*) FROM db_purchaseitems) AS details,
      (SELECT COUNT(*) FROM db_purchasepayments) AS payments,
      (SELECT COUNT(*) FROM db_supplier_payments) AS projection,
      (SELECT COUNT(*) FROM nx_purchase_event) AS events,
      (SELECT COUNT(*) FROM nx_purchase_command) AS commands,
      (SELECT COUNT(*) FROM nx_purchase_document) AS documents,
      (SELECT SUM(purchase_due) FROM db_suppliers) AS due`)[0];
    const beforeFaults = await measure();
    for (const failedStage of ['header', 'detail', 'stock', 'master', 'payment', 'audit', 'revision', 'command']) {
      const doomed = input({ initialPayment: { amount: '50', method: 'Cash', date: '2026-12-09', note: '' } });
      const broken = new PrismaPurchaseCommandRepository(db, (stage) => { if (stage === failedStage) throw new Error('injected'); });
      await assert.rejects(broken.execute(ctx, parsePurchaseCommand({ operation: 'create', input: doomed }), today), /injected/);
      assert.equal(await get(), base + 26);
      assert.equal(await repo.result(ctx, doomed.commandKey), null);
      assert.deepEqual(await measure(), beforeFaults);
    }
    const a = { operation: 'create', input: input() };
    const b = { operation: 'create', input: input({ lines: [{ ...line, quantity: 15 }] }) };
    await Promise.all([run(a), run(b)]);
    assert.equal(await get(), base + 66);
    const unpaid = await run({ operation: 'create', input: input() });
    const cancel = { operation: 'cancel', purchaseId: unpaid.purchaseId, commandKey: key(), expectedVersion: unpaid.version,
      reason: 'fixture reversal', date: '2026-12-09' };
    assert.equal((await run(cancel)).posting, 'reversed');
    assert.equal((await run(cancel)).replayed, true);
    assert.equal(await get(), base + 66);
    const payDoc = await run({ operation: 'create', input: input({ lines: [{ ...line, quantity: 1 }], terms: 'Kredit' }) });
    const payment = { operation: 'payment', purchaseId: payDoc.purchaseId, commandKey: key(), expectedVersion: payDoc.version,
      reason: 'fixture payment', note: '', amount: '400.00', method: 'Cash', date: '2026-12-09' };
    const paid = (await Promise.all([run(payment), run(payment)])).find((result) => !result.replayed);
    const second = await run({ ...payment, expectedVersion: paid.version, commandKey: key(), amount: '600.00' });
    const [settled] = await db.$queryRaw`SELECT paid_amount,payment_status FROM db_purchase WHERE id=${payDoc.purchaseId}`;
    assert.equal(settled.paid_amount, 1000);
    assert.equal(settled.payment_status, 'Paid');
    assert.equal((await db.$queryRaw`SELECT COUNT(*) AS n FROM db_purchasepayments WHERE purchase_id=${payDoc.purchaseId}`)[0].n, 2n);
    await assert.rejects(run({ ...payment, expectedVersion: second.version, commandKey: key(), amount: '0.01' }), /INVALID_PAYMENT/);
    assert.equal(await get(), base + 67);
    const posUrl = process.env.DATABASE_URL_WRITE;
    const target = new URL(posUrl);
    assert.equal(target.host, new URL(url).host);
    assert.equal(target.pathname, '/kkisi_purchase_staging');
    const posClient = new PrismaClient({ datasources: { db: { url: posUrl } } });
    try {
      const pos = new PrismaPosRepository(posClient, posClient);
      const sale = parseCheckout({ items: [{ itemId: 1, quantity: 10 }], paymentType: 'Cash', paidAmount: '100000', idempotencyKey: key() });
      const [receipt, checkout] = await Promise.all([
        run({ operation: 'create', input: input() }),
        pos.checkout(ctx, sale, today),
      ]);
      assert.equal(receipt.status, 'Received');
      assert.ok(checkout.saleId > 0);
      assert.equal(await get(), base + 82);
    } finally {
      await posClient.$disconnect();
    }
  } finally {
    await db.$disconnect();
  }
});

// Independent five-source oracle for any fixture item: legacy Pos_model formula, not the adapter's own query.
async function derivedStock(db, itemId) {
  const [row] = await db.$queryRaw`SELECT i.stock,
    (SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
    +(SELECT COALESCE(SUM(d.purchase_qty),0) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id WHERE YEAR(h.purchase_date)>=2025 AND h.purchase_status='Received' AND d.item_id=i.id)
    +(SELECT COALESCE(SUM(d.return_qty),0) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.return_qty),0) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.sales_qty),0) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id WHERE YEAR(h.sales_date)>=2025 AND h.sales_status='Final' AND d.item_id=i.id) AS derived
    FROM db_items i WHERE i.id=${itemId}`;
  assert.equal(Number(row.derived), row.stock, `item ${itemId} cache must equal its five counted sources`);
  return row.stock;
}

async function withClients(work) {
  const db = new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } } });
  const posClient = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_WRITE } } });
  try {
    const repo = new PrismaPurchaseCommandRepository(db);
    await work({ db, posClient, repo, run: async (command) => repo.execute(ctx, parsePurchaseCommand(command), today) });
  } finally {
    await posClient.$disconnect();
    await db.$disconnect();
  }
}
const unit = { ...line, unitsPerPack: 1 };

test('a receipt posts into a negative balance left by legacy writers', { skip: !enabled }, async (t) => {
  await withClients(async ({ db, run }) => {
    const negative = await derivedStock(db, 5);
    // Writer grants cannot recreate a negative balance, so a consumed fixture is reported rather than passed.
    if (negative + 4 >= 0) return t.skip('fixture item 5 is no longer negative; reload fixture_command_scenarios.sql');
    await run({ operation: 'create', input: input({ lines: [{ ...unit, itemId: 5, quantity: 4 }] }) });
    assert.equal(await derivedStock(db, 5), negative + 4);
    await run({ operation: 'create', input: input({ lines: [{ ...unit, itemId: 5, quantity: 25 }] }) });
    assert.equal(await derivedStock(db, 5), negative + 29);
  });
});

test('a reversal never drives stock below zero after a later sale consumed the receipt', { skip: !enabled }, async () => {
  await withClients(async ({ db, posClient, repo, run }) => {
    const start = await derivedStock(db, 6);
    const receipt = await run({ operation: 'create', input: input({ lines: [{ ...unit, itemId: 6, quantity: 5 }] }) });
    const pos = new PrismaPosRepository(posClient, posClient);
    await pos.checkout(ctx, parseCheckout({ items: [{ itemId: 6, quantity: start + 4 }], paymentType: 'Cash', paidAmount: '100000', idempotencyKey: key() }), today);
    assert.equal(await derivedStock(db, 6), 1);
    const cancel = { operation: 'cancel', purchaseId: receipt.purchaseId, commandKey: key(), expectedVersion: receipt.version, reason: 'fixture oversell', date: '2026-12-09' };
    await assert.rejects(run(cancel), /INSUFFICIENT_REVERSAL_STOCK/);
    assert.equal(await derivedStock(db, 6), 1);
    assert.equal(await repo.result(ctx, cancel.commandKey), null);
    const [{ returns }] = await db.$queryRaw`SELECT COUNT(*) AS returns FROM db_purchasereturn WHERE purchase_id=${receipt.purchaseId}`;
    assert.equal(returns, 0n);
    const [saved] = await db.$queryRaw`SELECT id FROM db_purchaseitems WHERE purchase_id=${receipt.purchaseId}`;
    await run({ operation: 'return', purchaseId: receipt.purchaseId, commandKey: key(), expectedVersion: receipt.version, reason: 'fixture covered return', date: '2026-12-09', lines: [{ lineId: saved.id, quantity: 1 }] });
    assert.equal(await derivedStock(db, 6), 0);
  });
});

test('master prices change only on an authorized, chronologically latest receipt', { skip: !enabled }, async () => {
  await withClients(async ({ db, run, repo }) => {
    const editor = { companyId: 1, userId: 3, roleId: 3 };
    const prices = async () => {
      const [row] = await db.$queryRaw`SELECT CAST(purchase_price AS DECIMAL(18,2)) AS cost, CAST(price AS DECIMAL(18,2)) AS price,
        CAST(sales_price AS DECIMAL(18,2)) AS selling FROM db_items WHERE id=6`;
      return { cost: row.cost.toFixed(2), price: row.price.toFixed(2), selling: row.selling.toFixed(2) };
    };
    const priced = (unitPrice, extra = {}) => ({ ...unit, itemId: 6, quantity: 2, unitPrice, ...extra });
    const original = await prices();
    const stockBefore = await derivedStock(db, 6);

    // T-PRICE / BR-007: a selling-price change needs items_edit; role 1 lacks it, so nothing is written.
    await assert.rejects(run({ operation: 'create', input: input({ lines: [priced('12.00', { sellingPriceUpdate: { unitPrice: '99.00' } })] }) }), /FORBIDDEN/);
    // T-SCOPE: a supplier of another company is unavailable.
    await assert.rejects(run({ operation: 'create', input: input({ supplierId: 2, lines: [priced('12.00')] }) }), /SUPPLIER_UNAVAILABLE/);
    // REQ-003: a nonposting save leaves stock and master prices alone.
    await run({ operation: 'create', input: input({ status: 'Pending', lines: [priced('55.00')] }) });
    assert.deepEqual(await prices(), original);
    assert.equal(await derivedStock(db, 6), stockBefore);

    // An older Ordered document, then a newer authorized receipt with explicit selling intent.
    const older = await run({ operation: 'create', input: input({ status: 'Ordered', lines: [priced('11.00')] }) });
    const newer = await repo.execute(editor, parsePurchaseCommand({ operation: 'create',
      input: input({ lines: [priced('12.00', { sellingPriceUpdate: { unitPrice: '18.00' } })] }) }), today);
    assert.deepEqual(await prices(), { cost: '12.00', price: '12.00', selling: '18.00' });
    assert.equal(await derivedStock(db, 6), stockBefore + 2);
    const [event] = await db.$queryRaw`SELECT snapshot_json FROM nx_purchase_event WHERE id=${newer.eventId}`;
    const [effect] = JSON.parse(event.snapshot_json).prices;
    assert.equal(effect.itemId, 6);
    assert.equal(effect.after.cost, '12.00');
    assert.equal(effect.after.selling, '18.00');

    // BR-003 / D-06 (replaces the earlier whole-receipt refusal, H-04): the late delivery posts its stock, but the
    // newer receipt keeps the product's last cost and selling price. The event records the skipped price effect.
    // A selling-price change on the late line would override the newer decision, so that variant is refused.
    await assert.rejects(repo.execute(editor, parsePurchaseCommand({ operation: 'receive', purchaseId: older.purchaseId, reason: 'late delivery',
      input: input({ expectedVersion: older.version, lines: [priced('11.00', { sellingPriceUpdate: { unitPrice: '17.00' } })] }) }), today), /UNSUPPORTED_POLICY/);
    const late = await run({ operation: 'receive', purchaseId: older.purchaseId, reason: 'late delivery',
      input: input({ expectedVersion: older.version, lines: [priced('11.00')] }) });
    assert.equal(late.posting, 'posted');
    assert.deepEqual(await prices(), { cost: '12.00', price: '12.00', selling: '18.00' });
    assert.equal(await derivedStock(db, 6), stockBefore + 4);
    const [lateEvent] = await db.$queryRaw`SELECT snapshot_json FROM nx_purchase_event WHERE id=${late.eventId}`;
    assert.deepEqual(JSON.parse(lateEvent.snapshot_json).prices, [{ itemId: 6, skipped: 'newer-receipt' }]);

    // Without selling intent a newer receipt updates cost and keeps the selling price.
    await run({ operation: 'create', input: input({ lines: [priced('13.00')] }) });
    assert.deepEqual(await prices(), { cost: '13.00', price: '13.00', selling: '18.00' });
    assert.equal(await derivedStock(db, 6), stockBefore + 6);
  });
});
