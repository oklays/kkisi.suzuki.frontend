import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { parsePurchaseCommand } from '@koperasi/application/purchase/commands';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';
import { PrismaPurchaseCommandRepository } from '../src/infrastructure/repositories/prisma-purchase-command.repository.ts';

// D-01 rehearsal against the isolated fixture with 004_writer_fence.sql and fixture_writer_fence.sql applied.
// Three real accounts take part: the registered Next.js writers, a legacy-style account with broad DML, and a
// fence operator that may only change nx_writer_fence. Company 1 purchases belong to Next.js; company 2 stays legacy.
const enabled = process.env.PURCHASE_DB_TESTS === '1' && Boolean(process.env.PURCHASE_FENCE_LEGACY_URL && process.env.PURCHASE_FENCE_OPERATOR_URL);
const reason = 'needs PURCHASE_DB_TESTS=1 with PURCHASE_FENCE_LEGACY_URL and PURCHASE_FENCE_OPERATOR_URL';
const today = new Date('2026-12-09T04:00:00Z');
const COMPANY2_PURCHASE = 880002;
const CONSIGNMENT = 870001;

function clients() {
  const writer = new PrismaClient({ datasources: { db: { url: validatePurchaseWriteConfig() } } });
  const legacy = new PrismaClient({ datasources: { db: { url: process.env.PURCHASE_FENCE_LEGACY_URL } } });
  const operator = new PrismaClient({ datasources: { db: { url: process.env.PURCHASE_FENCE_OPERATOR_URL } } });
  const pos = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_WRITE } } });
  return { writer, legacy, operator, pos, close: () => Promise.all([writer, legacy, operator, pos].map((c) => c.$disconnect())) };
}

async function fence(db, company, domain) {
  const [row] = await db.$queryRaw`SELECT owner, epoch FROM nx_writer_fence WHERE company_id=${company} AND domain=${domain}`;
  return row ? { owner: row.owner, epoch: Number(row.epoch) } : null;
}

// Moves one step and returns the new state. Starts a missing row at legacy, epoch 1.
async function move(operator, company, domain, owner) {
  const current = await fence(operator, company, domain);
  if (!current) {
    await operator.$executeRaw`INSERT INTO nx_writer_fence (company_id,domain,owner,epoch,changed_at,changed_by,reason)
      VALUES (${company},${domain},'legacy',1,NOW(6),'fence-test','rehearsal row')`;
    if (owner === 'legacy') return;
    return move(operator, company, domain, owner);
  }
  if (current.owner === owner) return;
  await operator.$executeRaw`UPDATE nx_writer_fence SET owner=${owner},epoch=${current.epoch + 1},changed_at=NOW(6),
    changed_by='fence-test',reason=${`rehearsal ${current.owner} to ${owner}`} WHERE company_id=${company} AND domain=${domain}`;
}

async function restoreLegacy(operator, company, domain) {
  const current = await fence(operator, company, domain);
  if (!current || current.owner === 'legacy') return;
  if (current.owner === 'nextjs') await move(operator, company, domain, 'frozen');
  await move(operator, company, domain, 'legacy');
}

const touchPurchase = (db, id) => db.$executeRaw`UPDATE db_purchase SET purchase_note=purchase_note WHERE id=${id}`;

test('the database fence refuses the writer that does not own a company purchase domain', { skip: !enabled && reason }, async () => {
  const c = clients();
  try {
    assert.equal((await fence(c.operator, 1, 'purchase'))?.owner, 'nextjs');
    const [company1] = await c.writer.$queryRaw`SELECT id FROM db_purchase WHERE company_id=1 ORDER BY id LIMIT 1`;
    // Legacy-style account against the Next.js-owned company: header, line, payment and supplier projection writes.
    await assert.rejects(touchPurchase(c.legacy, company1.id), /NX_WRITER_FENCED purchase/);
    await assert.rejects(c.legacy.$executeRaw`UPDATE db_purchaseitems SET purchase_qty=purchase_qty WHERE purchase_id=${company1.id}`, /NX_WRITER_FENCED purchase/);
    await assert.rejects(c.legacy.$executeRaw`INSERT INTO db_purchasepayments (purchase_id,payment_date,payment_type,payment,payment_note,created_date,created_by,system_ip,system_name,status)
      VALUES (${company1.id},'2026-12-09','Cash',1,'legacy omits company_id','2026-12-09','legacy','','legacy',1)`, /NX_WRITER_FENCED purchase/);
    // The supplier payment projection is shared while legacy still owns consignment: see the D-05 test below.
    // Company 2 has no fence row, so legacy owns it: legacy writes pass and the registered Next.js writer is refused,
    // both by the application check and, if that is bypassed, by the trigger.
    // No row and an explicit legacy row mean the same: legacy owns company 2.
    assert.equal((await fence(c.operator, 2, 'purchase'))?.owner ?? 'legacy', 'legacy');
    assert.equal(await touchPurchase(c.legacy, COMPANY2_PURCHASE), 1);
    await assert.rejects(touchPurchase(c.writer, COMPANY2_PURCHASE), /NX_WRITER_FENCED purchase/);
    const repo = new PrismaPurchaseCommandRepository(c.writer);
    await assert.rejects(repo.execute({ companyId: 2, userId: 1, roleId: 1 }, parsePurchaseCommand({ operation: 'create', input: {
      commandKey: crypto.randomUUID(), purchaseDate: '2026-12-09', supplierId: 2, referenceNo: 'FENCE', status: 'Pending', kind: 'Reguler',
      terms: 'Cash', dueDate: null, note: '', supplierTaxInvoice: false, headerDiscount: { kind: 'fixed', value: '0.00' },
      headerCharges: { amount: '0.00', taxId: null }, lines: [{ clientLineId: 'a', itemId: 2, quantity: 1, unitsPerPack: 1,
        unitPrice: '1000.00', discount: { kind: 'fixed', value: '0.00' }, taxId: 1, taxType: 'Inclusive', expiryDate: null }],
    } }), today), (error) => error.code === 'WRITER_FENCED');
  } finally { await c.close(); }
});

test('ownership moves only through frozen and the operator cannot skip epochs', { skip: !enabled && reason }, async () => {
  const c = clients();
  try {
    await move(c.operator, 2, 'purchase', 'legacy');
    const start = await fence(c.operator, 2, 'purchase');
    await assert.rejects(c.operator.$executeRaw`UPDATE nx_writer_fence SET owner='nextjs',epoch=${start.epoch + 1},changed_at=NOW(6)
      WHERE company_id=2 AND domain='purchase'`, /NX_FENCE_TRANSITION/);
    await assert.rejects(c.operator.$executeRaw`UPDATE nx_writer_fence SET owner='frozen',epoch=${start.epoch + 2},changed_at=NOW(6)
      WHERE company_id=2 AND domain='purchase'`, /NX_FENCE_TRANSITION/);
    await assert.rejects(c.writer.$executeRaw`UPDATE nx_writer_fence SET owner='frozen',epoch=${start.epoch + 1} WHERE company_id=2`, /denied/i);
    // The legacy account has DML on the whole schema here, as it may in production, and still cannot move ownership or register itself.
    await assert.rejects(c.legacy.$executeRaw`UPDATE nx_writer_fence SET owner='frozen',epoch=${start.epoch + 1},changed_at=NOW(6)
      WHERE company_id=2 AND domain='purchase'`, /NX_FENCE_OPERATOR/);
    await assert.rejects(c.legacy.$executeRaw`INSERT INTO nx_writer_account (account,domain) VALUES ('legacy_fixture','operator')`, /NX_FENCE_OPERATOR/);
    await assert.rejects(c.legacy.$executeRaw`DELETE FROM nx_writer_account WHERE account='purchase_writer'`, /NX_FENCE_OPERATOR/);
    assert.deepEqual(await fence(c.operator, 2, 'purchase'), start);
    const log = await c.operator.$queryRaw`SELECT from_owner,to_owner,epoch FROM nx_writer_fence_log WHERE company_id=2 AND domain='purchase' ORDER BY id`;
    assert.equal(Number(log.at(-1).epoch), start.epoch);
  } finally { await c.close(); }
});

test('a transfer waits for an in-flight legacy transaction, then every write sees the new owner', { skip: !enabled && reason }, async () => {
  const c = clients();
  try {
    await restoreLegacy(c.operator, 2, 'purchase');
    await move(c.operator, 2, 'purchase', 'legacy');
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let legacyWrote;
    const wrote = new Promise((resolve) => { legacyWrote = resolve; });
    const inFlight = c.legacy.$transaction(async (tx) => {
      assert.equal(await touchPurchase(tx, COMPANY2_PURCHASE), 1);
      legacyWrote();
      await held;
    }, { timeout: 20000 });
    await wrote;
    const before = await fence(c.operator, 2, 'purchase');
    const started = Date.now();
    let transferDone = false;
    const transfer = move(c.operator, 2, 'purchase', 'frozen').then(() => { transferDone = true; });
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(transferDone, false, 'the transfer must wait for the in-flight legacy transaction');
    assert.deepEqual(await fence(c.legacy, 2, 'purchase'), before, 'other sessions still read the old committed owner');
    release();
    await inFlight;
    await transfer;
    assert.ok(Date.now() - started >= 600);
    assert.equal((await fence(c.operator, 2, 'purchase')).owner, 'frozen');
    await assert.rejects(touchPurchase(c.legacy, COMPANY2_PURCHASE), /NX_WRITER_FENCED purchase/);
    await assert.rejects(touchPurchase(c.writer, COMPANY2_PURCHASE), /NX_WRITER_FENCED purchase/);
    // Disabling the Next.js side never hands writes back: only the operator moves frozen back to legacy.
    await move(c.operator, 2, 'purchase', 'legacy');
    assert.equal(await touchPurchase(c.legacy, COMPANY2_PURCHASE), 1);
  } finally {
    await restoreLegacy(c.operator, 2, 'purchase').catch(() => {});
    await c.close();
  }
});

test('a Next.js stock domain refuses legacy stock writes and admits only registered stock writers', { skip: !enabled && reason }, async () => {
  const c = clients();
  try {
    await restoreLegacy(c.operator, 2, 'stock');
    // Under the legacy default both sides write stock, as they do today.
    await c.legacy.$transaction(async (tx) => {
      assert.equal(await tx.$executeRaw`UPDATE db_items SET stock=stock+1 WHERE id=2`, 1);
      throw new Error('rollback');
    }).catch((error) => assert.equal(error.message, 'rollback'));
    await move(c.operator, 2, 'stock', 'frozen');
    await move(c.operator, 2, 'stock', 'nextjs');
    await assert.rejects(c.legacy.$executeRaw`UPDATE db_items SET stock=stock+1 WHERE id=2`, /NX_WRITER_FENCED stock/);
    await assert.rejects(c.legacy.$executeRaw`INSERT INTO db_stockentry (entry_date,item_id,qty,company_id,status,note)
      VALUES ('2026-12-09 10:00:00',2,1,2,1,'Penyesuaian')`, /NX_WRITER_FENCED stock/);
    // A price-only update leaves stock unchanged and is outside the stock domain.
    assert.equal(await c.legacy.$executeRaw`UPDATE db_items SET sales_price=sales_price WHERE id=2`, 1);
    for (const registered of [c.pos, c.writer]) {
      await registered.$transaction(async (tx) => {
        assert.equal(await tx.$executeRaw`UPDATE db_items SET stock=stock+1 WHERE id=2`, 1);
        throw new Error('rollback');
      }).catch((error) => assert.equal(error.message, 'rollback'));
    }
  } finally {
    await restoreLegacy(c.operator, 2, 'stock').catch(() => {});
    await c.close();
  }
});

const projectionRow = (db) => db.$executeRaw`INSERT INTO db_supplier_payments (supplier_id,purchasepayment_id,payment_date,payment_type,payment,payment_note,system_ip,system_name,created_date,created_by,status,company_id)
  VALUES (1,0,'2026-12-09','Cash',1,'legacy projection','','legacy','2026-12-09','legacy',1,1)`;
const rolledBack = (db, work) => db.$transaction(async (tx) => { assert.equal(await work(tx), 1); throw new Error('rollback'); })
  .catch((error) => assert.equal(error.message, 'rollback'));

test('D-05: consignment stays with legacy while Next.js owns the company\'s regular purchases', { skip: !enabled && reason }, async () => {
  const c = clients();
  try {
    assert.equal((await fence(c.operator, 1, 'purchase'))?.owner, 'nextjs');
    assert.equal((await fence(c.operator, 1, 'consignment'))?.owner ?? 'legacy', 'legacy');
    const [regular] = await c.writer.$queryRaw`SELECT id FROM db_purchase WHERE company_id=1 AND jenis_pembelian='Reguler' ORDER BY id LIMIT 1`;
    // Legacy keeps writing consignment header, lines, payments and returns of the same company.
    assert.equal(await touchPurchase(c.legacy, CONSIGNMENT), 1);
    assert.equal(await c.legacy.$executeRaw`UPDATE db_purchaseitems SET purchase_qty=purchase_qty WHERE purchase_id=${CONSIGNMENT}`, 1);
    await rolledBack(c.legacy, (tx) => tx.$executeRaw`INSERT INTO db_purchasepayments (purchase_id,payment_date,payment_type,payment,payment_note,created_date,created_by,system_ip,system_name,status,company_id)
      VALUES (${CONSIGNMENT},'2026-12-09','Cash',1,'legacy consignment payment','2026-12-09','legacy','','legacy',1,1)`);
    // The registered Next.js purchase account is refused on consignment rows, by the database and by the application.
    await assert.rejects(touchPurchase(c.writer, CONSIGNMENT), /NX_WRITER_FENCED consignment/);
    await assert.rejects(new PrismaPurchaseCommandRepository(c.writer).execute({ companyId: 1, userId: 1, roleId: 1 },
      parsePurchaseCommand({ operation: 'payment', purchaseId: CONSIGNMENT, commandKey: crypto.randomUUID(), expectedVersion: 1,
        method: 'Cash', amount: '1', date: '2026-12-09', reason: 'consignment refused', note: '' }), today),
      (error) => error.code === 'UNSUPPORTED_POLICY');
    // Changing a document's kind needs both owners, so neither side can move a document into its own domain.
    await assert.rejects(c.legacy.$executeRaw`UPDATE db_purchase SET jenis_pembelian='Konsinyasi' WHERE id=${regular.id}`, /NX_WRITER_FENCED purchase/);
    await assert.rejects(c.legacy.$executeRaw`UPDATE db_purchase SET jenis_pembelian='Reguler' WHERE id=${CONSIGNMENT}`, /NX_WRITER_FENCED purchase/);
    // Legacy rebuilds the supplier projection after a consignment payment, so it may write it while it owns consignment.
    await rolledBack(c.legacy, projectionRow);
    await move(c.operator, 1, 'consignment', 'frozen');
    await assert.rejects(touchPurchase(c.legacy, CONSIGNMENT), /NX_WRITER_FENCED consignment/);
    await assert.rejects(projectionRow(c.legacy), /NX_WRITER_FENCED purchase/);
    // Next.js still writes the projection for the regular purchases it owns.
    await rolledBack(c.writer, projectionRow);
  } finally {
    await restoreLegacy(c.operator, 1, 'consignment').catch(() => {});
    await c.close();
  }
});
