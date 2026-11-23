import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTxFilter, buildTransactions, parseTxFilter, transactionPeriodWindow, txFilterOptions } from '../../src/features/transactions/services/transactions.ts';
import { readOrders } from '../../src/server/kosipa/store.reader.ts';

const order = (id, date) => ({ id, date, code: `ORD-${id}`, amount: '1000.00', status: 'delivered', ppob: false });

test('transaction period URLs normalize legacy labels and refuse malformed or duplicate periods', () => {
  assert.equal(parseTxFilter({ periode: 'Okt 2026' }).period, '2026-10');
  assert.equal(parseTxFilter({ periode: '2026-12' }).period, '2026-12');
  assert.equal(parseTxFilter({}).period, '');
  for (const periode of ['2026-13', '2026-1', 'xxxx', ['2026-11', '2026-12']]) {
    const parsed = parseTxFilter({ periode });
    assert.equal(parsed.period, null);
    assert.deepEqual(applyTxFilter(buildTransactions([], [order(1, '2026-11-05')]), parsed), []);
  }
});

test('period options preserve observed and bookmarked months and follow the Jakarta calendar', () => {
  const items = buildTransactions([], [order(1, '2025-01-01'), order(2, '0000-00-00')]);
  const options = txFilterOptions(items, '2024-02', new Date('2026-10-31T17:00:00Z'));
  assert.deepEqual(options.periods.slice(0, 2), ['2026-11', '2026-10']);
  assert.deepEqual(options.periods.slice(-2), ['2025-01', '2024-02']);
  assert.equal(options.periods.length, 14);
});

test('a selected December includes its first day and ends at the following January', () => {
  assert.deepEqual(transactionPeriodWindow('2026-12'), { from: '2026-12-01', toExclusive: '2027-01-01' });
  assert.throws(() => transactionPeriodWindow('2026-13'), /INVALID_TRANSACTION_PERIOD/);
});

test('transaction merge keeps recorded date-time order and compares equal-time IDs numerically', () => {
  const items = buildTransactions([], [order(9, '2026-11-01 12:00:00'), order(10, '2026-11-01 12:00:00'), order(11, '2026-11-01 02:00:00'), order(12, '2026-10-31 23:59:59')]);
  assert.deepEqual(items.map((item) => item.key), ['o10', 'o9', 'o11', 'o12']);
  assert.deepEqual(applyTxFilter(items, parseTxFilter({ periode: 'Nov 2026' })).map((item) => item.key), ['o10', 'o9', 'o11']);
});

test('the online order reader binds inclusive start and exclusive end before the date-ordered limit', async () => {
  let call;
  const db = { query: async (sql, params) => {
    call = { sql, params };
    return [[{ id: 1, created: '2026-12-01 00:00:00', order_code: 'ORD-1' }]];
  } };
  const result = await readOrders(db, ['10234'], 40, { from: '2026-12-01', toExclusive: '2027-01-01' });
  assert.deepEqual(call.params, [['10234'], '2026-12-01', '2027-01-01', 40]);
  assert.match(call.sql, /nik_kar IN \(\?\).*created_at >= \? AND created_at < \? ORDER BY created_at DESC, id DESC LIMIT \?/s);
  assert.equal(result[0].date, '2026-12-01 00:00:00');
});
