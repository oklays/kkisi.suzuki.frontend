import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURCHASE_BASELINE_POLICY_V1,
  allocatePurchaseTotal,
  calculatePurchase,
  purchaseReturnValueSen,
} from '../src/purchase/index.ts';

// Golden fixtures for D-03 baseline v1. Expected values were computed by hand from BUSINESS_RULES_FINAL.md, not by
// running the calculator, and each step is written out so a reviewer can redo it.
const taxRatesBps = new Map([[1, 0], [2, 1100]]);
const policy = { taxRatesBps, fixturePolicy: PURCHASE_BASELINE_POLICY_V1 };
const line = (overrides) => ({
  clientLineId: overrides.clientLineId ?? 'a', itemId: 1, quantity: 1, unitsPerPack: 1, unitPrice: '1000.00',
  discount: { kind: 'fixed', value: '0' }, taxId: 1, taxType: 'Inclusive', expiryDate: null, ...overrides,
});
const doc = (lines, headerDiscount = { kind: 'fixed', value: '0' }, headerCharges = { amount: '0', taxId: null }) => ({ lines, headerDiscount, headerCharges });

test('G1 mixed exclusive and inclusive tax, percent and fixed discounts, header discount, charges and ceiling', () => {
  const totals = calculatePurchase(doc([
    // 3 x 1,234.50 = 370,350 sen; 10% discount 37,035 -> net 333,315; 11% exclusive tax 36,664.65 -> 36,665; line 369,980
    line({ clientLineId: 'a', quantity: 3, unitPrice: '1234.50', discount: { kind: 'percent', value: '10' }, taxId: 2, taxType: 'Exclusive' }),
    // 2 x 5,000.00 = 1,000,000 sen; fixed 250.00 -> net 975,000; 11% inclusive tax 975,000*1100/11100 = 96,621.62 -> 96,622
    line({ clientLineId: 'b', itemId: 2, quantity: 2, unitPrice: '5000.00', discount: { kind: 'fixed', value: '250.00' }, taxId: 2 }),
  ], { kind: 'percent', value: '5' }, { amount: '1500.00', taxId: null }), policy);
  assert.deepEqual(totals.lines.map((l) => [l.grossSen, l.discountSen, l.netSen, l.taxSen, l.exclusiveTaxSen, l.totalSen]), [
    [370_350, 37_035, 333_315, 36_665, 36_665, 369_980],
    [1_000_000, 25_000, 975_000, 96_622, 0, 975_000],
  ]);
  // Header 5% of the discounted subtotal 1,308,315 = 65,415.75 -> 65,416. Exclusive tax stays outside that base.
  assert.equal(totals.subtotalSen, 1_308_315);
  assert.equal(totals.headerDiscountSen, 65_416);
  assert.equal(totals.headerChargeSen, 150_000);
  // 1,308,315 - 65,416 + 36,665 + 150,000 = 1,429,564 -> ceiling to whole Rupiah adds 36 sen.
  assert.equal(totals.unroundedTotalSen, 1_429_564);
  assert.equal(totals.roundingSen, 36);
  assert.equal(totals.totalSen, 1_429_600);
});

test('G2 legacy percentage header defect is not reproduced', () => {
  // Deployed final_total subtracts the raw input 10 from 1,000 and shows 990 (evidence R01). Baseline v1 applies 10%.
  const totals = calculatePurchase(doc([line({ unitPrice: '1000.00' })], { kind: 'percent', value: '10' }), policy);
  assert.equal(totals.headerDiscountSen, 10_000);
  assert.equal(totals.totalSen, 90_000);
});

test('G3 rounding boundaries: exact Rupiah is never raised, one sen over rounds up a whole Rupiah', () => {
  assert.equal(calculatePurchase(doc([line({ unitPrice: '1000.00' })]), policy).roundingSen, 0);
  const oneSen = calculatePurchase(doc([line({ unitPrice: '1000.01' })]), policy);
  assert.equal(oneSen.roundingSen, 99);
  assert.equal(oneSen.totalSen, 100_100);
  // Half-up at the sen step: 3 x 0.05 with 11% exclusive tax = 15 sen; tax 1.65 -> 2 sen, then ceiling.
  const half = calculatePurchase(doc([line({ quantity: 3, unitPrice: '0.05', taxId: 2, taxType: 'Exclusive' })]), policy);
  assert.deepEqual([half.lines[0].taxSen, half.unroundedTotalSen, half.totalSen], [2, 17, 100]);
});

test('G4 large documents stay exact up to the money ceiling', () => {
  // 200 lines x 999,999 units x 9,999.99 is far beyond a safe integer and must be rejected, not rounded.
  assert.throws(() => calculatePurchase(doc(Array.from({ length: 2 }, (_, i) => line({ clientLineId: String(i), quantity: 999_999_999, unitPrice: '99999999999.99' }))), policy),
    { code: 'MONEY_OVERFLOW' });
  const big = calculatePurchase(doc(Array.from({ length: 200 }, (_, i) => line({ clientLineId: String(i), itemId: i + 1, quantity: 1_000, unitPrice: '12345.67' }))), policy);
  assert.equal(big.totalSen, 200 * 1_000 * 1_234_567);
});

test('allocation always adds up to the document total and is deterministic', () => {
  // 1,429,600 x 369,980 / 1,344,980 = 393,257.31 and x 975,000 / 1,344,980 = 1,036,342.69: the larger remainder gets the sen.
  assert.deepEqual(allocatePurchaseTotal(1_429_600, [{ totalSen: 369_980, quantity: 3 }, { totalSen: 975_000, quantity: 2 }]), [393_257, 1_036_343]);
  // Equal remainders: the earlier line receives the sen.
  assert.deepEqual(allocatePurchaseTotal(100, [{ totalSen: 1, quantity: 1 }, { totalSen: 1, quantity: 1 }, { totalSen: 1, quantity: 1 }]), [34, 33, 33]);
  assert.deepEqual(allocatePurchaseTotal(0, [{ totalSen: 5, quantity: 1 }, { totalSen: 7, quantity: 1 }]), [0, 0]);
  assert.deepEqual(allocatePurchaseTotal(1_000, [{ totalSen: 0, quantity: 1 }, { totalSen: 0, quantity: 3 }]), [250, 750]);
  for (let seed = 1; seed <= 300; seed++) {
    const lines = Array.from({ length: 1 + (seed % 9) }, (_, i) => ({ totalSen: ((seed * 7919 + i * 104729) % 1_000_003), quantity: 1 + (i % 4) }));
    if (!lines.some((l) => l.totalSen > 0)) continue;
    const total = (seed * 15485863) % 50_000_000;
    const parts = allocatePurchaseTotal(total, lines);
    assert.equal(parts.reduce((s, p) => s + p, 0), total);
    assert.deepEqual(allocatePurchaseTotal(total, lines), parts);
  }
});

test('successive partial returns add up exactly to the line share', () => {
  // A line share of 1,036,265 sen for 2 units: returning 1 unit is 518,132.5 -> 518,133, the second unit 518,132.
  assert.equal(purchaseReturnValueSen(1_036_265, 2, 0, 1), 518_133);
  assert.equal(purchaseReturnValueSen(1_036_265, 2, 1, 1), 518_132);
  for (let seed = 1; seed <= 200; seed++) {
    const quantity = 1 + (seed % 37);
    const share = (seed * 104_723) % 9_000_000;
    let returned = 0;
    let value = 0;
    while (returned < quantity) {
      const step = Math.min(quantity - returned, 1 + ((seed + returned) % 5));
      value += purchaseReturnValueSen(share, quantity, returned, step);
      returned += step;
    }
    assert.equal(value, share);
  }
  assert.throws(() => purchaseReturnValueSen(1000, 2, 1, 2), { code: 'RETURN_QUANTITY_EXCEEDED' });
});
