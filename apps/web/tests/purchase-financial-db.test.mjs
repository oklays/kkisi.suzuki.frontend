import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PURCHASE_BASELINE_POLICY_V1 } from '@koperasi/domain/purchase';
import { parsePurchaseCommand } from '@koperasi/application/purchase/commands';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';
import { PrismaPurchaseCommandRepository } from '../src/infrastructure/repositories/prisma-purchase-command.repository.ts';

// D-03, D-04, D-06 and H-05 on the isolated fixture. Expected amounts are worked out by hand in the comments; the
// implementation is only ever compared with them and with raw source rows, never with its own helpers.
// Run DB suites with --test-concurrency=1: they share fixture items.
const enabled = process.env.PURCHASE_DB_TESTS === '1';
const today = new Date('2026-12-09T04:00:00Z');
const ctx = { companyId: 1, userId: 1, roleId: 1 };
const key = () => crypto.randomUUID();
const base = (overrides = {}) => ({ clientLineId: 'a', itemId: 1, quantity: 10, unitsPerPack: 5, unitPrice: '1000.00',
  discount: { kind: 'fixed', value: '0' }, taxId: 1, taxType: 'Inclusive', expiryDate: null, ...overrides });
const input = (overrides = {}) => ({ commandKey: key(), purchaseDate: '2026-12-09', supplierId: 1, referenceNo: 'FIN', status: 'Received',
  kind: 'Reguler', terms: 'Kredit', dueDate: '2026-12-31', note: '', supplierTaxInvoice: false, lines: [base()],
  headerDiscount: { kind: 'fixed', value: '0' }, headerCharges: { amount: '0', taxId: null }, ...overrides });

async function setup(fn) {
  const db = new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } } });
  const repo = new PrismaPurchaseCommandRepository(db, undefined, PURCHASE_BASELINE_POLICY_V1);
  const run = (command) => repo.execute(ctx, parsePurchaseCommand(command), today);
  try { await fn({ db, run }); } finally { await db.$disconnect(); }
}

const sen = (value) => Math.round(Number(value) * 100);
async function header(db, id) {
  const [row] = await db.$queryRaw`SELECT grand_total, paid_amount, payment_status, return_bit FROM db_purchase WHERE id=${id}`;
  return { total: sen(row.grand_total), paid: sen(row.paid_amount), status: row.payment_status, returned: row.return_bit };
}
async function supplier(db) {
  const [row] = await db.$queryRaw`SELECT purchase_due, purchase_return_due FROM db_suppliers WHERE id=1`;
  return { due: sen(row.purchase_due), returnDue: sen(row.purchase_return_due) };
}
// Stock from the five sources, computed here rather than by the adapter.
async function derived(db, itemId) {
  const [row] = await db.$queryRaw`SELECT i.stock,
    (SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
    +(SELECT COALESCE(SUM(d.purchase_qty),0) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id WHERE YEAR(h.purchase_date)>=2025 AND h.purchase_status='Received' AND d.item_id=i.id)
    +(SELECT COALESCE(SUM(d.return_qty),0) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.return_qty),0) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.sales_qty),0) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id WHERE YEAR(h.sales_date)>=2025 AND h.sales_status='Final' AND d.item_id=i.id) AS derived
    FROM db_items i WHERE i.id=${itemId}`;
  assert.equal(Number(row.derived), row.stock, `item ${itemId} cache must equal its five sources`);
  return row.stock;
}

test('H-05/D-04: taxed and discounted purchase, partial payment, two partial returns and a cancellation net the payable exactly once', { skip: !enabled }, async () => {
  await setup(async ({ db, run }) => {
    const stock1 = await derived(db, 1);
    const stock6 = await derived(db, 6);
    const start = await supplier(db);
    const created = await run({ operation: 'create', input: input({
      lines: [
        // 10 x 1,234.50 = 1,234,500 sen; 10% = 123,450; net 1,111,050; 11% exclusive = 122,215.5 -> 122,216; line 1,233,266
        base({ clientLineId: 'a', unitPrice: '1234.50', discount: { kind: 'percent', value: '10' }, taxId: 2, taxType: 'Exclusive' }),
        // 4 x 5,000.00 = 2,000,000; fixed 250.00 -> net 1,975,000; 11% inclusive tax inside; line 1,975,000
        base({ clientLineId: 'b', itemId: 6, unitsPerPack: 1, quantity: 4, unitPrice: '5000.00', discount: { kind: 'fixed', value: '250.00' }, taxId: 2 }),
      ],
      // header 5% of 3,086,050 = 154,302.5 -> 154,303; charges 150,000
      headerDiscount: { kind: 'percent', value: '5' }, headerCharges: { amount: '1500.00', taxId: null },
    }) });
    // 3,086,050 - 154,303 + 122,216 + 150,000 = 3,203,963 -> ceiling 3,204,000
    const T = 3_204_000;
    assert.equal(created.totalSen, T);
    assert.deepEqual(await header(db, created.purchaseId), { total: T, paid: 0, status: 'Unpaid', returned: '0' });
    assert.equal(await derived(db, 1), stock1 + 10);
    assert.equal(await derived(db, 6), stock6 + 4);
    assert.deepEqual(await supplier(db), { due: start.due + T, returnDue: start.returnDue });

    const paid = await run({ operation: 'payment', reason: 'pembayaran supplier', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: created.version,
      amount: '10000.00', method: 'Transfer', date: '2026-12-09', note: 'sebagian' });
    const P = 1_000_000;
    assert.deepEqual(await header(db, created.purchaseId), { total: T, paid: P, status: 'Partial', returned: '0' });

    // Line shares of T over weights 1,233,266 and 1,975,000 (sum 3,208,266): 1,231,626.14 and 1,972,373.86 -> 1,231,626 / 1,972,374.
    const lines = await db.$queryRaw`SELECT id FROM db_purchaseitems WHERE purchase_id=${created.purchaseId} ORDER BY id`;
    // 3 of 10 units of line a: 1,231,626 x 3 / 10 = 369,487.8 -> 369,488
    const r1 = await run({ operation: 'return', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: paid.version,
      reason: 'rusak', date: '2026-12-09', lines: [{ lineId: lines[0].id, quantity: 3 }] });
    assert.deepEqual(await header(db, created.purchaseId), { total: T - 369_488, paid: P, status: 'Partial', returned: '1' });
    // 1 of 4 units of line b: 1,972,374 / 4 = 493,093.5 -> 493,094
    const r2 = await run({ operation: 'return', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: r1.version,
      reason: 'kemasan', date: '2026-12-09', lines: [{ lineId: lines[1].id, quantity: 1 }] });
    const afterReturns = T - 369_488 - 493_094;
    assert.deepEqual(await header(db, created.purchaseId), { total: afterReturns, paid: P, status: 'Partial', returned: '1' });
    // Every return row is settled by the offset: nothing is owed back separately, so return due is unchanged.
    const returns = await db.$queryRaw`SELECT grand_total, paid_amount, payment_status FROM db_purchasereturn WHERE purchase_id=${created.purchaseId} ORDER BY id`;
    assert.deepEqual(returns.map((r) => [sen(r.grand_total), sen(r.paid_amount), r.payment_status]), [[369_488, 369_488, 'Paid'], [493_094, 493_094, 'Paid']]);
    assert.deepEqual(await supplier(db), { due: start.due + afterReturns - P, returnDue: start.returnDue });

    // Cancel the rest: line a 1,231,626 - 369,488 = 862,138; line b 1,972,374 - 493,094 = 1,479,280; together exactly afterReturns.
    const cancelled = await run({ operation: 'cancel', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: r2.version,
      reason: 'batal seluruh sisa', date: '2026-12-09' });
    assert.equal(cancelled.posting, 'reversed');
    assert.deepEqual(await header(db, created.purchaseId), { total: 0, paid: P, status: 'Paid', returned: '1' });
    const [last] = await db.$queryRaw`SELECT grand_total FROM db_purchasereturn WHERE purchase_id=${created.purchaseId} ORDER BY id DESC LIMIT 1`;
    assert.equal(sen(last.grand_total), 862_138 + 1_479_280);
    // The amount already paid is now a supplier credit of exactly P, carried once in purchase_due.
    assert.deepEqual(await supplier(db), { due: start.due - P, returnDue: start.returnDue });
    const [event] = await db.$queryRaw`SELECT snapshot_json FROM nx_purchase_event WHERE id=${cancelled.eventId}`;
    assert.deepEqual(JSON.parse(event.snapshot_json).settlement, { paidSen: P, outstandingBeforeSen: afterReturns - P, outstandingAfterSen: -P, supplierCreditSen: P, refundReceivableSen: 0 });
    assert.equal(await derived(db, 1), stock1);
    assert.equal(await derived(db, 6), stock6);
    // A fully reversed document accepts no further payment or reversal.
    await assert.rejects(run({ operation: 'payment', reason: 'pembayaran supplier', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: cancelled.version,
      amount: '1.00', method: 'Cash', date: '2026-12-09', note: '' }), /INVALID_TRANSITION/);

    // Put item tax and cost back to the fixture values for the other suites.
    await run({ operation: 'create', input: input({ terms: 'Cash', dueDate: null, lines: [base({ quantity: 5 }), base({ clientLineId: 'b', itemId: 6, unitsPerPack: 1, quantity: 1, unitPrice: '13.00' })] }) });
  });
});

test('D-04: a paid purchase corrected to a lower cost leaves a supplier credit and refuses further payment', { skip: !enabled }, async () => {
  await setup(async ({ db, run }) => {
    const start = await supplier(db);
    const stock6 = await derived(db, 6);
    const line = base({ itemId: 6, unitsPerPack: 1, quantity: 10, unitPrice: '1000.00' });
    const created = await run({ operation: 'create', input: input({ lines: [line] }) });
    const paid = await run({ operation: 'payment', reason: 'pembayaran supplier', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: created.version,
      amount: '10000.00', method: 'Cash', date: '2026-12-09', note: 'lunas' });
    assert.deepEqual(await header(db, created.purchaseId), { total: 1_000_000, paid: 1_000_000, status: 'Paid', returned: '0' });
    // Correct the agreed price to 900.00: total 900,000; paid stays 1,000,000; credit 100,000.
    const corrected = await run({ operation: 'correct', purchaseId: created.purchaseId, reason: 'harga sesuai faktur',
      input: input({ expectedVersion: paid.version, lines: [{ ...line, unitPrice: '900.00' }] }) });
    assert.deepEqual(await header(db, created.purchaseId), { total: 900_000, paid: 1_000_000, status: 'Paid', returned: '0' });
    assert.deepEqual(await supplier(db), { due: start.due - 100_000, returnDue: start.returnDue });
    const [cost] = await db.$queryRaw`SELECT CAST(purchase_price AS DECIMAL(18,2)) AS cost FROM db_items WHERE id=6`;
    assert.equal(cost.cost.toFixed(2), '900.00');
    assert.equal(await derived(db, 6), stock6 + 10);
    const [event] = await db.$queryRaw`SELECT snapshot_json FROM nx_purchase_event WHERE id=${corrected.eventId}`;
    const snapshot = JSON.parse(event.snapshot_json);
    assert.equal(snapshot.before.totalSen, 1_000_000);
    assert.equal(snapshot.after.totals.totalSen, 900_000);
    assert.equal(snapshot.policy, 'baseline-v1');
    await assert.rejects(run({ operation: 'payment', reason: 'pembayaran supplier', purchaseId: created.purchaseId, commandKey: key(), expectedVersion: corrected.version,
      amount: '1.00', method: 'Cash', date: '2026-12-09', note: '' }), /INVALID_PAYMENT/);
    // A later product-master edit (here 950.00) survives a quantity-only correction of the older document.
    assert.equal(await db.$executeRaw`UPDATE db_items SET purchase_price=950, price=950 WHERE id=6`, 1);
    const quantity = await run({ operation: 'correct', purchaseId: created.purchaseId, reason: 'jumlah diterima 8',
      input: input({ expectedVersion: corrected.version, lines: [{ ...line, unitPrice: '900.00', quantity: 8 }] }) });
    assert.equal(await derived(db, 6), stock6 + 8);
    const [master] = await db.$queryRaw`SELECT snapshot_json FROM nx_purchase_event WHERE id=${quantity.eventId}`;
    assert.deepEqual(JSON.parse(master.snapshot_json).prices, []);
    const [kept] = await db.$queryRaw`SELECT CAST(purchase_price AS DECIMAL(18,2)) AS cost FROM db_items WHERE id=6`;
    assert.equal(kept.cost.toFixed(2), '950.00');
    assert.deepEqual(await header(db, created.purchaseId), { total: 720_000, paid: 1_000_000, status: 'Paid', returned: '0' });
    await run({ operation: 'create', input: input({ terms: 'Cash', dueDate: null, lines: [base({ itemId: 6, unitsPerPack: 1, quantity: 1, unitPrice: '13.00' })] }) });
  });
});

test('D-06: a backdated receipt into a period counted by an approved stock opname is refused; later dates post', { skip: !(enabled && process.env.PURCHASE_FENCE_LEGACY_URL) }, async () => {
  const legacy = new PrismaClient({ datasources: { db: { url: process.env.PURCHASE_FENCE_LEGACY_URL } } });
  try {
    const [existing] = await legacy.$queryRaw`SELECT id FROM db_inventory_so WHERE doc_no='SO-FIXTURE-CLOSED' AND company_id=1`;
    if (!existing) {
      await legacy.$executeRaw`INSERT INTO db_inventory_so (doc_no,periode,periode_bl,periode_th,doc_date_start,doc_date_end,doc_status,doc_remarks,company_id,created_by,created_date)
        VALUES ('SO-FIXTURE-CLOSED','2026-12','12',2026,'2026-12-01','2026-12-05',1,'synthetic approved count','1','fixture','2026-12-05')`;
      const [so] = await legacy.$queryRaw`SELECT id FROM db_inventory_so WHERE doc_no='SO-FIXTURE-CLOSED' AND company_id=1`;
      await legacy.$executeRaw`INSERT INTO db_inventory_so_dtl (so_id,item_id,barcode,nama_barang,qty_system,qty_actual,qty_adjust,purchase_price,sub_total,note,created_by,created_date,status,konsinyasi,expire,item_type)
        VALUES (${so.id},1,'FIX-BC1','Fixture item',0,0,0,0,0,'','fixture','2026-12-05',1,0,'2027-01-01','Produk Jadi')`;
    }
  } finally { await legacy.$disconnect(); }
  await setup(async ({ db, run }) => {
    const stock = await derived(db, 1);
    await assert.rejects(run({ operation: 'create', input: input({ purchaseDate: '2026-12-04', lines: [base({ quantity: 5 })] }) }), /CLOSED_PERIOD/);
    await assert.rejects(run({ operation: 'create', input: input({ purchaseDate: '2026-12-05', lines: [base({ quantity: 5 })] }) }), /CLOSED_PERIOD/);
    assert.equal(await derived(db, 1), stock);
    // Nonposting saves are not movements, and a date after the counted period posts normally.
    const ordered = await run({ operation: 'create', input: input({ purchaseDate: '2026-12-04', status: 'Ordered', lines: [base({ quantity: 5 })] }) });
    await assert.rejects(run({ operation: 'receive', purchaseId: ordered.purchaseId, reason: 'datang', input: input({ purchaseDate: '2026-12-04', expectedVersion: ordered.version, lines: [base({ quantity: 5 })] }) }), /CLOSED_PERIOD/);
    await run({ operation: 'create', input: input({ purchaseDate: '2026-12-06', lines: [base({ quantity: 5 })] }) });
    assert.equal(await derived(db, 1), stock + 5);
  });
});

test('every Next.js purchase reconciles from raw rows: original total less returns, payments table, settled returns', { skip: !enabled }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } } });
  try {
    const documents = await db.$queryRaw`SELECT h.id, h.grand_total, h.paid_amount, h.purchase_status, m.state FROM nx_purchase_document m
      JOIN db_purchase h ON h.id=m.purchase_id AND h.company_id=m.company_id ORDER BY h.id`;
    assert.ok(documents.length > 0);
    let checked = 0;
    for (const doc of documents) {
      const events = await db.$queryRaw`SELECT operation, snapshot_json FROM nx_purchase_event WHERE purchase_id=${doc.id} ORDER BY version`;
      let original = null;
      let returned = 0;
      for (const event of events) {
        const s = JSON.parse(event.snapshot_json);
        if (s.after?.totals) original = s.after.totals.totalSen;
        if (typeof s.returnTotalSen === 'number') returned += s.returnTotalSen;
      }
      const [payments] = await db.$queryRaw`SELECT COALESCE(SUM(payment),0) AS paid FROM db_purchasepayments WHERE purchase_id=${doc.id}`;
      assert.equal(sen(doc.paid_amount), sen(payments.paid), `purchase ${doc.id} paid_amount must equal its payment rows`);
      if (original === null) continue;
      assert.equal(sen(doc.grand_total), original - returned, `purchase ${doc.id} net total must equal original less returns`);
      checked++;
    }
    assert.ok(checked > 0);
    // Returns recorded with an H-05 settlement carry no separate refund due: the return row is settled by the offset.
    const settled = await db.$queryRaw`SELECT e.snapshot_json, CAST(r.grand_total AS DECIMAL(18,2)) AS total, CAST(r.paid_amount AS DECIMAL(18,2)) AS paid
      FROM nx_purchase_event e JOIN db_purchasereturn r ON r.id=e.source_id WHERE e.source_table='db_purchasereturn'`;
    let withSettlement = 0;
    for (const row of settled) {
      const snapshot = JSON.parse(row.snapshot_json);
      assert.equal(sen(row.total), snapshot.returnTotalSen);
      if (!snapshot.settlement) continue;
      withSettlement++;
      assert.equal(sen(row.paid), sen(row.total));
      assert.equal(snapshot.settlement.refundReceivableSen, 0);
    }
    assert.ok(withSettlement > 0);
  } finally { await db.$disconnect(); }
});
