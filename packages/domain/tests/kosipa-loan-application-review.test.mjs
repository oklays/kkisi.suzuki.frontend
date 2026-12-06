import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateLoanReview, resolveLoanReviewPolicy } from '../src/kosipa/loan-application-review.ts';

const mobile = { minAmount: '100000', maxAmount: '2000000', minMonths: 1, maxMonths: 10, active: true };
const terms = { method: 'Flat', rate: '1.00', admin: '0.00', insurance: '0.00', maxAmount: '2000000', maxMonths: 12, active: true };
const policy = resolveLoanReviewPolicy('KASBON >1X POT', mobile, [terms]);

test('matches the legacy Flat fixture and includes obligations even when no scheduled rows are available', () => {
  const result = calculateLoanReview(policy, { amount: '1000000', months: 4 }, { salary: '8427890', existing: '3607266' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.schedule.rows.map(row => [row.principalSen, row.interestSen, row.totalSen, row.balanceAfterSen]), [
    [25000000, 1000000, 26000000, 75000000], [25000000, 1000000, 26000000, 50000000],
    [25000000, 1000000, 26000000, 25000000], [25000000, 1000000, 26000000, 0],
  ]);
  assert.equal(result.schedule.totalSen, 104000000);
  assert.equal(result.payroll.projectedSen, 386726600);
  assert.equal(result.payroll.limitSen, 589952300);
});

test('uses the intersection of mobile and variant limits and rejects invalid draft fields', () => {
  assert.deepEqual([policy.minMonths, policy.maxMonths], [2, 10]);
  for (const [patch, field] of [[{amount: '1000000.50'}, 'amount'], [{amount: '2000001'}, 'amount'], [{months: 1}, 'months']]) {
    assert.equal(calculateLoanReview(policy, { amount: '1000000', months: 4, ...patch }, null).field, field);
  }
});

test('ambiguous terms and inactive products cannot validate draft changes', () => {
  assert.equal(resolveLoanReviewPolicy('PINJAMAN REGULAR', mobile, [terms, { ...terms, insurance: '1' }]), null);
  assert.equal(resolveLoanReviewPolicy('KASBON', { ...mobile, active: false }, [terms]).editable, false);
});

test('keeps one-time fees separate from an annuity schedule and makes unknown salary explicit', () => {
  const policy = resolveLoanReviewPolicy('KASBON', mobile, [{ ...terms, method: 'Anuitas', rate: '0', admin: '2.50', insurance: '0.25' }]);
  const result = calculateLoanReview(policy, { amount: '1000000', months: 3 }, { salary: null, existing: '0' });
  assert.equal(result.ok, true);
  assert.equal(result.adminSen, 2500000);
  assert.equal(result.insuranceSen, 250000);
  assert.equal(result.schedule.totalSen, 100000000);
  assert.equal(result.schedule.rows.at(-1).balanceAfterSen, 0);
  assert.equal(result.payroll.limitSen, null);
});
