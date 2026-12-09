import assert from 'node:assert/strict';
import test from 'node:test';
import {
  eligiblePurchaseDetailActions,
  previewPurchaseReturn,
  readPurchaseDetailCommandReply,
} from '../src/components/purchase/detail-action-model.ts';

const permissions = { edit: true, pay: true, return: true, cancel: true };
const purchase = {
  kind: 'Reguler', status: 'Received', recordStatus: 1, date: '2026-12-09', lineCount: 2,
  grandTotalSen: 100_000, paidSen: 0, discountSen: 0, chargesSen: 0, roundOffLegacySen: 0,
};
const detail = { purchase, version: 2, posting: 'posted', warnings: [] };
const today = '2026-12-09';
const eligibility = (patch, patchPurchase, grants = permissions) =>
  eligiblePurchaseDetailActions({ ...detail, ...patch, purchase: { ...purchase, ...patchPurchase } }, grants, today);

test('detail actions require a current regular staging document and individual permissions', () => {
  assert.deepEqual(eligibility({}, {}), { edit: true, pay: true, return: true, cancel: true });
  assert.deepEqual(eligibility({}, {}, { edit: false, pay: true, return: false, cancel: false }),
    { edit: false, pay: true, return: false, cancel: false });
  for (const value of [
    eligibility({ version: null }),
    eligibility({ posting: 'reversed' }),
    eligibility({ warnings: ['LINE_STATUS_MISMATCH'] }),
    eligibility({}, { kind: 'Konsinyasi' }),
    eligibility({}, { date: '2024-12-31' }),
  ]) {
    assert.equal(value, null);
  }
});

test('eligibility honors payment, return and posting dependencies (D-04)', () => {
  // Paid and partly paid receipts can be corrected, returned or cancelled; what was paid beyond the new total stays as
  // supplier credit. Only a document that already has returns is no longer corrected.
  assert.deepEqual(eligibility({}, { paidSen: 30_000 }), { edit: true, pay: true, return: true, cancel: true });
  assert.deepEqual(eligibility({}, { paidSen: 100_000 }), { edit: true, pay: false, return: true, cancel: true });
  assert.deepEqual(eligibility({}, { grandTotalSen: 50_000, paidSen: 100_000 }), { edit: true, pay: false, return: true, cancel: true });
  assert.deepEqual(eligibility({ warnings: ['LEGACY_RETURN_TOTAL'] }),
    { edit: false, pay: true, return: true, cancel: true });
  assert.deepEqual(eligibility({ warnings: ['LEGACY_RETURN_TOTAL'] }, { grandTotalSen: 0 }),
    { edit: false, pay: false, return: false, cancel: false });
  assert.deepEqual(eligibility({ posting: 'not-posted' }, { status: 'Pending' }),
    { edit: true, pay: false, return: false, cancel: true });
  assert.deepEqual(eligibility({ posting: 'not-posted' }, { status: 'Ordered', paidSen: 1 }),
    { edit: false, pay: false, return: false, cancel: false });
  // D-03: discounted, charged and rounded documents use the same line shares as the server.
  assert.deepEqual(eligibility({}, { discountSen: 500, chargesSen: 100, roundOffLegacySen: -37 }), { edit: true, pay: true, return: true, cancel: true });
});

test('return preview uses each line share of the document total, cumulatively per line', () => {
  const lines = [
    { id: 10, purchased: 3, returned: 0, remaining: 3, shareSen: 1_500 },
    { id: 12, purchased: 1, returned: 0, remaining: 1, shareSen: 700 },
  ];
  // 1,500 x 2 / 3 = 1,000 and 700 x 1 / 1 = 700.
  assert.deepEqual(previewPurchaseReturn(lines, { 10: '2', 12: '1' }, 2_200), {
    lines: [{ lineId: 10, quantity: 2 }, { lineId: 12, quantity: 1 }],
    baseQuantity: 3,
    totalSen: 1_700,
  });
  for (const quantities of [{ 12: '2' }, { 12: '0.5' }, { 12: '1e0' }, { 10: '4' }]) {
    assert.equal(previewPurchaseReturn(lines, quantities, 2_200), null);
  }
  assert.equal(previewPurchaseReturn(lines, { 10: '2', 12: '1' }, 1_600), null);
  assert.deepEqual(previewPurchaseReturn(lines, {}, 2_200), { lines: [], baseQuantity: 0, totalSen: 0 });
  // A share of 1,333 after a header discount: 2 of 3 units = 888.67 -> 889; the last unit is 1,333 - 889 = 444.
  assert.equal(previewPurchaseReturn([{ id: 1, purchased: 3, returned: 0, remaining: 3, shareSen: 1_333 }], { 1: '2' }, 1_333).totalSen, 889);
  assert.equal(previewPurchaseReturn([{ id: 1, purchased: 3, returned: 2, remaining: 1, shareSen: 1_333 }], { 1: '1' }, 444).totalSen, 444);
});

test('command-result classification preserves uncertain outcomes and stale-request failures', () => {
  const result = {
    purchaseId: 7, code: 'EXAMPLE', version: 3, status: 'Received', posting: 'posted',
    eventId: 1, totalSen: 100_000, replayed: true,
  };
  assert.deepEqual(readPurchaseDetailCommandReply(200, { result }, 7, 2, 'lookup'), { kind: 'committed', result });
  assert.deepEqual(readPurchaseDetailCommandReply(200, { result: { ...result, purchaseId: 8 } }, 7, 2, 'lookup'), { kind: 'unknown' });
  assert.deepEqual(readPurchaseDetailCommandReply(200, { result: { ...result, version: 2 } }, 7, 2, 'submit'), { kind: 'unknown' });
  assert.deepEqual(readPurchaseDetailCommandReply(404, { error: 'NOT_FOUND' }, 7, 2, 'lookup'), { kind: 'unknown' });
  assert.deepEqual(readPurchaseDetailCommandReply(503, { error: 'PURCHASE_UNAVAILABLE' }, 7, 2, 'submit'), { kind: 'unknown' });
  assert.deepEqual(readPurchaseDetailCommandReply(429, { error: 'TOO_MANY_REQUESTS' }, 7, 2, 'submit'), { kind: 'unknown' });
  assert.deepEqual(readPurchaseDetailCommandReply(409, { error: 'VERSION_CONFLICT' }, 7, 2, 'submit'),
    { kind: 'rejected', code: 'VERSION_CONFLICT' });
});
