import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEMBERS } from '../../integration/seed.mjs';
import { businessMonth } from '../../src/lib/utils/dates.ts';
import { readerDb } from '../../src/server/container.ts';
import * as store from '../../src/server/kosipa/store.reader.ts';

const member = ({ memberId, nik }) => ({ memberId, nikKeys: [nik] });
const a = member(MEMBERS.a);
const b = member(MEMBERS.b);
const month = businessMonth(new Date());
const db = readerDb();

after(async () => { await db.end(); });

test('cash POS history requires an authorized NIK and records only verified returns', async () => {
  assert.equal(typeof store.readTransactionSales, 'function');
  const history = await store.readTransactionSales(db, a, { from: month.start, toExclusive: month.endExclusive, limit: 50 });
  assert.deepEqual(history.filter((row) => row.cashPos).map(({ code, total, returnedAmount }) => ({ code, total, returnedAmount })), [
    { code: 'SL-UJI-CASH-A', total: '28000.00', returnedAmount: '7000.00' },
    { code: 'SL-UJI-CASH-LEGACY', total: '16000.00', returnedAmount: undefined },
  ]);
  assert.ok(history.some((row) => row.paymentType === 'Kredit'));
  assert.ok(history.some((row) => row.ppob));
  const foreign = await store.readTransactionSales(db, b, { limit: 50 });
  assert.deepEqual(foreign.filter((row) => row.cashPos).map((row) => [row.code, row.returnedAmount]), [['SL-UJI-CASH-B', undefined]]);
  const reusedNik = await store.readTransactionSales(db, member(MEMBERS.resignedAndActive), { limit: 50 });
  assert.ok(!reusedNik.some((row) => row.code === 'SL-UJI-CASH-AMBIGUOUS'));
});

test('cash receipt items require the owning member and are bounded to active same-branch lines', async () => {
  assert.equal(typeof store.readCashPosReceipt, 'function');
  assert.deepEqual(await store.readCashPosReceipt(db, a, 6), {
    items: [{ label: 'BERAS UJI 5 KG', quantity: 2, unitPriceSen: 1_400_000, totalSen: 2_800_000 }],
    hasMore: false,
  });
  for (const id of [5, 7, 8, 9, 10, 11, 12, 14]) {
    assert.equal(await store.readCashPosReceipt(db, a, id), null, `unowned or ineligible sale ${id}`);
  }
  assert.equal(await store.readCashPosReceipt(db, b, 6), null);
  const many = await store.readCashPosReceipt(db, b, 7);
  assert.equal(many.items.length, 50);
  assert.equal(many.hasMore, true);
  assert.equal(many.items[0].label, 'BERAS UJI 5 KG');
  await assert.rejects(db.query('SELECT purchase_price FROM db_salesitems LIMIT 1'));
  await assert.rejects(db.query('SELECT description FROM db_salesitems LIMIT 1'));
  await assert.rejects(db.query('SELECT nomor_tujuan FROM db_salesitems LIMIT 1'));
  await assert.rejects(db.query('SELECT sales_id FROM kkisi_mobile_legacy.db_salesitems LIMIT 1'));
});
