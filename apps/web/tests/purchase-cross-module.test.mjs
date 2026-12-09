// WS-12: purchase receipts race the other Next.js stock writers through their real adapters and least-privilege accounts on
// the disposable kkisi_purchase_staging fixture (fixture_cross_module.sql + fixture_cross_module_grants.sql.tpl).
// Every outcome is checked with an independent five-source SQL oracle (legacy Pos_model formula), never the adapters' own reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parseCheckout } from '@koperasi/domain/pos/sale';
import { parseReturnRequest } from '@koperasi/domain/sales/return';
import { parseProductAdjustment, parseStockOpnameCount, parseStockOpnameCreate } from '@koperasi/domain/inventory';
import { parsePurchaseCommand } from '@koperasi/application/purchase/commands';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';
import { PrismaPurchaseCommandRepository } from '../src/infrastructure/repositories/prisma-purchase-command.repository.ts';
import { PrismaPosRepository } from '../src/infrastructure/repositories/prisma-pos.repository.ts';
import { PrismaSalesReturnRepository } from '../src/infrastructure/repositories/prisma-sales-return.repository.ts';
import { PrismaInventoryRepository } from '../src/infrastructure/repositories/prisma-inventory.repository.ts';
import { PrismaProductEditRepository } from '../src/infrastructure/repositories/prisma-product-edit.repository.ts';

const urls = {
  pos: process.env.DATABASE_URL_WRITE, ret: process.env.DATABASE_URL_RETURN_WRITE,
  inv: process.env.DATABASE_URL_INVENTORY_WRITE, product: process.env.DATABASE_URL_PRODUCT_WRITE,
};
const enabled = process.env.PURCHASE_DB_TESTS === '1' && Object.values(urls).every(Boolean);
const skip = !enabled && 'set PURCHASE_DB_TESTS=1 and the four fixture writer URLs';
const now = new Date('2026-12-09T04:00:00Z');
const day = '2026-12-09';
const ctx = { companyId: 1, userId: 1, roleId: 1 };
const invCtx = { companyId: 1, userId: 1, canSwitchBranch: false, canSupervise: true };
// Product adjustments need items_edit, held by the fixture's role 3 editor (role 1 deliberately lacks it).
const editor = { companyId: 1, userId: 3 };
const RETURN_ITEM = 11, OPNAME_ITEM = 12, ADJUST_ITEM = 13, LEGACY_ITEM = 14;

const receipt = (itemId, quantity) => ({ operation: 'create', input: {
  commandKey: crypto.randomUUID(), purchaseDate: day, supplierId: 1, referenceNo: 'WS12', status: 'Received', kind: 'Reguler',
  terms: 'Cash', dueDate: null, note: '', supplierTaxInvoice: false,
  headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null },
  lines: (Array.isArray(itemId) ? itemId : [itemId]).map((id, index) => ({ clientLineId: `l${index}`, itemId: id, quantity, unitsPerPack: 1,
    unitPrice: '1000.00', discount: { kind: 'fixed', value: '0.00' }, taxId: 1, taxType: 'Inclusive', expiryDate: null })),
} });

/** Independent five-source oracle; also asserts the cache equals it. */
async function stock(db, itemId) {
  const row = await sources(db, itemId);
  assert.equal(row.derived, row.stock, `item ${itemId}: cache must equal its five counted sources`);
  return row.stock;
}
async function sources(db, itemId) {
  const [row] = await db.$queryRaw`SELECT i.stock, i.status_so,
    (SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
    +(SELECT COALESCE(SUM(d.purchase_qty),0) FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id WHERE YEAR(h.purchase_date)>=2025 AND h.purchase_status='Received' AND d.item_id=i.id)
    +(SELECT COALESCE(SUM(d.return_qty),0) FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.return_qty),0) FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id WHERE YEAR(h.return_date)>=2025 AND d.item_id=i.id)
    -(SELECT COALESCE(SUM(d.sales_qty),0) FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id WHERE YEAR(h.sales_date)>=2025 AND h.sales_status='Final' AND d.item_id=i.id) AS derived
    FROM db_items i WHERE i.id=${itemId}`;
  return { stock: row.stock, derived: Number(row.derived) };
}

async function withWriters(work) {
  const reader = new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } } });
  const clients = Object.fromEntries(Object.entries(urls).map(([name, url]) => [name, new PrismaClient({ datasources: { db: { url } } })]));
  for (const url of Object.values(urls)) assert.equal(new URL(url).pathname, '/kkisi_purchase_staging', 'fixture database only');
  try {
    const purchase = new PrismaPurchaseCommandRepository(reader);
    await work({
      db: reader, clients,
      purchase: (command) => purchase.execute(ctx, parsePurchaseCommand(command), now),
      pos: new PrismaPosRepository(clients.pos, clients.pos),
      returns: new PrismaSalesReturnRepository(clients.ret, clients.ret),
      inventory: new PrismaInventoryRepository(clients.inv, clients.inv),
      product: new PrismaProductEditRepository(clients.product, clients.product),
    });
  } finally {
    await Promise.all([reader, ...Object.values(clients)].map((client) => client.$disconnect()));
  }
}
const sell = (pos, itemId, quantity) => pos.checkout(ctx, parseCheckout({ items: [{ itemId, quantity }], paymentType: 'Cash', paidAmount: '100000', idempotencyKey: crypto.randomUUID() }), now);
const code = (error) => error?.code ?? error?.message;

test('purchase receipts and sales returns of the same item commit in either order without losing units', { skip }, async () => {
  await withWriters(async ({ db, purchase, pos, returns }) => {
    for (let round = 0; round < 6; round++) {
      const sale = await sell(pos, RETURN_ITEM, 3);
      const before = await stock(db, RETURN_ITEM);
      const [received, refunded] = await Promise.all([
        purchase(receipt(RETURN_ITEM, 5)),
        returns.create(ctx, sale.saleId, parseReturnRequest({ items: [{ itemId: RETURN_ITEM, quantity: 2 }], reason: 'WS12 race', idempotencyKey: crypto.randomUUID() }), now),
      ]);
      assert.equal(received.posting, 'posted');
      assert.equal(refunded.replayed ?? false, false);
      assert.equal(await stock(db, RETURN_ITEM), before + 5 + 2, `round ${round}`);
    }
  });
});

test('an opname count and approval serialize with receipts: either the receipt is counted or it is refused while locked', { skip }, async () => {
  await withWriters(async ({ db, purchase, inventory }) => {
    const seen = { countedReceipt: 0, lockedReceipt: 0, receiptAfterApproval: 0, refusedBeforeApproval: 0 };
    for (let round = 0; round < 6; round++) {
      const document = await inventory.create(invCtx, parseStockOpnameCreate({ requestKey: crypto.randomUUID(), period: `WS12 ${round}`, startDate: day, endDate: day, remarks: 'WS12 race' }), now);
      const before = await stock(db, OPNAME_ITEM);
      const counted = before - 1;
      const [receiptResult, countResult] = await Promise.allSettled([
        purchase(receipt(OPNAME_ITEM, 7)),
        inventory.count(invCtx, parseStockOpnameCount({ id: document.id, itemId: OPNAME_ITEM, actualQty: counted, note: 'WS12' }), now),
      ]);
      assert.equal(countResult.status, 'fulfilled', code(countResult.reason));
      const [line] = await db.$queryRaw`SELECT qty_system FROM db_inventory_so_dtl WHERE so_id=${document.id} AND item_id=${OPNAME_ITEM}`;
      if (receiptResult.status === 'fulfilled') {
        // Receipt first: the count snapshot already contains it.
        assert.equal(line.qty_system, before + 7);
        seen.countedReceipt++;
      } else {
        assert.equal(code(receiptResult.reason), 'ITEM_LOCKED');
        assert.equal(line.qty_system, before);
        seen.lockedReceipt++;
      }
      const system = line.qty_system;
      const [approveResult, lateReceipt] = await Promise.allSettled([
        inventory.approve(invCtx, document.id, now),
        purchase(receipt(OPNAME_ITEM, 4)),
      ]);
      assert.equal(approveResult.status, 'fulfilled', code(approveResult.reason));
      if (lateReceipt.status === 'fulfilled') {
        // Approval first released the lock; the receipt adds to the counted quantity, never to the stale system quantity.
        assert.equal(await stock(db, OPNAME_ITEM), counted + 4);
        seen.receiptAfterApproval++;
      } else {
        assert.equal(code(lateReceipt.reason), 'ITEM_LOCKED');
        assert.equal(await stock(db, OPNAME_ITEM), counted);
        seen.refusedBeforeApproval++;
      }
      // The posted adjustment is counted minus the system quantity the count captured, so the receipt is neither lost nor doubled.
      const [{ qty_adjust: posted }] = await db.$queryRaw`SELECT qty_adjust FROM db_inventory_so_dtl WHERE so_id=${document.id} AND item_id=${OPNAME_ITEM}`;
      assert.equal(posted, counted - system);
    }
    console.log('WS-12 opname orderings observed:', JSON.stringify(seen));
  });
});

test('a stock adjustment prepared before a receipt is refused instead of overwriting the received units', { skip }, async () => {
  await withWriters(async ({ db, purchase, product }) => {
    const seen = { adjustFirst: 0, receiptFirst: 0 };
    for (let round = 0; round < 8; round++) {
      const before = await stock(db, ADJUST_ITEM);
      const { product: snapshot } = await product.snapshot(editor, ADJUST_ITEM);
      const adjustment = parseProductAdjustment({ id: ADJUST_ITEM, revision: snapshot.revision, quantity: before - 2, reason: 'Rusak' });
      const [adjusted, received] = await Promise.allSettled([product.adjust(editor, adjustment, now), purchase(receipt(ADJUST_ITEM, 6))]);
      assert.equal(received.status, 'fulfilled', code(received.reason));
      if (adjusted.status === 'fulfilled') {
        assert.equal(adjusted.value.delta, -2);
        assert.equal(await stock(db, ADJUST_ITEM), before - 2 + 6);
        seen.adjustFirst++;
      } else {
        assert.equal(code(adjusted.reason), 'PRODUCT_CHANGED');
        assert.equal(await stock(db, ADJUST_ITEM), before + 6, 'the received units survive');
        seen.receiptFirst++;
      }
    }
    console.log('WS-12 adjustment orderings observed:', JSON.stringify(seen));
  });
});

test('a mixed burst of purchase, POS, return and adjustment writers never deadlocks and keeps every item reconciled', { skip }, async () => {
  await withWriters(async ({ db, purchase, pos, returns, product }) => {
    const sales = [];
    for (let i = 0; i < 3; i++) sales.push(await sell(pos, RETURN_ITEM, 2));
    const before = { [RETURN_ITEM]: await stock(db, RETURN_ITEM), [ADJUST_ITEM]: await stock(db, ADJUST_ITEM) };
    const { product: snapshot } = await product.snapshot(editor, ADJUST_ITEM);
    const work = [
      // Lines in both item orders: lock order is company first, so opposite line orders cannot deadlock.
      ...Array.from({ length: 4 }, () => purchase(receipt([RETURN_ITEM, ADJUST_ITEM], 3))),
      ...Array.from({ length: 4 }, () => purchase(receipt([ADJUST_ITEM, RETURN_ITEM], 2))),
      ...Array.from({ length: 3 }, () => sell(pos, ADJUST_ITEM, 1)),
      ...sales.map((sale) => returns.create(ctx, sale.saleId, parseReturnRequest({ items: [{ itemId: RETURN_ITEM, quantity: 1 }], reason: 'WS12 burst', idempotencyKey: crypto.randomUUID() }), now)),
      product.adjust(editor, parseProductAdjustment({ id: ADJUST_ITEM, revision: snapshot.revision, quantity: before[ADJUST_ITEM] - 1, reason: 'Hilang' }), now),
    ];
    const results = await Promise.allSettled(work);
    const failures = results.filter((result) => result.status === 'rejected').map((result) => code(result.reason));
    // Only the stale-revision adjustment may lose; a deadlock or lock timeout would show as P2034/1213/1205 here.
    assert.ok(failures.every((failure) => failure === 'PRODUCT_CHANGED'), JSON.stringify(failures));
    const adjusted = results.at(-1).status === 'fulfilled' ? -1 : 0;
    assert.equal(await stock(db, RETURN_ITEM), before[RETURN_ITEM] + 4 * 3 + 4 * 2 + 3);
    assert.equal(await stock(db, ADJUST_ITEM), before[ADJUST_ITEM] + 4 * 3 + 4 * 2 - 3 + adjusted);
    console.log('WS-12 burst: 15 concurrent writes, refused:', JSON.stringify(failures));
  });
});

test('the schema-wide inventory account cannot touch the fence or write purchases owned by Next.js', { skip }, async () => {
  await withWriters(async ({ clients }) => {
    const inv = clients.inv;
    await assert.rejects(inv.$executeRaw`UPDATE nx_writer_fence SET owner='legacy' WHERE company_id=1 AND domain='purchase'`, /NX_|denied|fence/i);
    await assert.rejects(inv.$executeRaw`INSERT INTO nx_writer_account (account, domain) VALUES ('purchase_fixture_inv','purchase')`, /NX_|denied|fence/i);
    await assert.rejects(inv.$executeRaw`DELETE FROM nx_writer_fence WHERE company_id=1`, /NX_|denied|fence/i);
    await assert.rejects(inv.$executeRaw`UPDATE db_purchase SET paid_amount=paid_amount WHERE company_id=1 ORDER BY id LIMIT 1`, /NX_WRITER_FENCED/);
    const [fence] = await inv.$queryRaw`SELECT owner FROM nx_writer_fence WHERE company_id=1 AND domain='purchase'`;
    assert.equal(fence.owner, 'nextjs');
  });
});

// Legacy Pos_model::update_items_quantity writes an absolute five-source total without a row lock. This interleaving is the
// residual risk while the stock domain is still legacy-owned: it must be detected by the purchase writer, healed by a fresh
// recompute, and prevented outright once the stock domain belongs to Next.js.
const legacyUrls = [process.env.PURCHASE_FENCE_LEGACY_URL, process.env.PURCHASE_FENCE_OPERATOR_URL];
test('a stale legacy stock recompute is detected, healed, and refused once Next.js owns the stock domain', { skip: (!enabled || !legacyUrls.every(Boolean)) && 'also needs the fence legacy and operator URLs' }, async () => {
  await withWriters(async ({ db, purchase }) => {
    const legacy = new PrismaClient({ datasources: { db: { url: legacyUrls[0] } } });
    const operator = new PrismaClient({ datasources: { db: { url: legacyUrls[1] } } });
    const owner = async () => (await operator.$queryRaw`SELECT owner, epoch FROM nx_writer_fence WHERE company_id=1 AND domain='stock'`)[0];
    const step = async (to) => {
      const current = await owner();
      if (!current) {
        await operator.$executeRaw`INSERT INTO nx_writer_fence (company_id,domain,owner,epoch,changed_at,changed_by,reason)
          VALUES (1,'stock','legacy',1,NOW(6),'ws12','rehearsal row')`;
        return step(to);
      }
      if (current.owner !== to) await operator.$executeRaw`UPDATE nx_writer_fence SET owner=${to}, epoch=${Number(current.epoch) + 1},
        changed_at=NOW(6), changed_by='ws12', reason=${`WS-12 ${current.owner} to ${to}`} WHERE company_id=1 AND domain='stock'`;
    };
    try {
      assert.equal((await owner())?.owner ?? 'legacy', 'legacy');
      const before = await stock(db, LEGACY_ITEM);
      // Legacy reads the total, a Next.js receipt commits, then legacy writes its stale total back.
      const { derived: staleTotal } = await sources(legacy, LEGACY_ITEM);
      await purchase(receipt(LEGACY_ITEM, 5));
      assert.equal(await legacy.$executeRaw`UPDATE db_items SET stock=${staleTotal} WHERE id=${LEGACY_ITEM}`, 1);
      assert.deepEqual(await sources(db, LEGACY_ITEM), { stock: before, derived: before + 5 }, 'the stale write hides five received units');
      // Detection: the next receipt refuses to post on a drifted cache instead of compounding it.
      await assert.rejects(purchase(receipt(LEGACY_ITEM, 1)), /HISTORICAL_RECONCILIATION_REQUIRED/);
      assert.deepEqual(await sources(db, LEGACY_ITEM), { stock: before, derived: before + 5 });
      // Healing: legacy's own next recompute (fresh read) restores the cache; receipts post again.
      const { derived: fresh } = await sources(legacy, LEGACY_ITEM);
      await legacy.$executeRaw`UPDATE db_items SET stock=${fresh} WHERE id=${LEGACY_ITEM}`;
      assert.equal(await stock(db, LEGACY_ITEM), before + 5);
      // Prevention: with company 1 stock owned by Next.js the same stale write is refused by the database.
      await step('frozen');
      await step('nextjs');
      const { derived: staleAgain } = await sources(legacy, LEGACY_ITEM);
      await purchase(receipt(LEGACY_ITEM, 2));
      await assert.rejects(legacy.$executeRaw`UPDATE db_items SET stock=${staleAgain} WHERE id=${LEGACY_ITEM}`, /NX_WRITER_FENCED stock/);
      assert.equal(await stock(db, LEGACY_ITEM), before + 7);
    } finally {
      const current = await owner().catch(() => null);
      if (current?.owner === 'nextjs') await step('frozen').catch(() => {});
      if ((await owner().catch(() => null))?.owner === 'frozen') await step('legacy').catch(() => {});
      await Promise.all([legacy.$disconnect(), operator.$disconnect()]);
    }
    assert.equal((await db.$queryRaw`SELECT owner FROM nx_writer_fence WHERE company_id=1 AND domain='stock'`)[0].owner, 'legacy', 'stock domain restored');
  });
});
