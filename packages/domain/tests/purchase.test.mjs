import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURCHASE_FIXTURE_POLICY,
  PurchaseError,
  assertPurchaseTransition,
  calculatePurchase,
  parsePurchaseCommandKey,
  parsePurchaseMoney,
  parseSavePurchase,
  purchaseLineIdentity,
  purchaseStockDeltas,
  resolvePurchaseQuantity,
} from '../src/purchase/index.ts';

const noDiscount = { kind: 'fixed', value: '0' };
const noCharges = { amount: '0', taxId: null };
const line = (changes = {}) => ({
  clientLineId: 'line-1',
  itemId: 7,
  quantity: 1,
  unitsPerPack: 1,
  unitPrice: '1000',
  discount: noDiscount,
  taxId: 1,
  taxType: 'Inclusive',
  expiryDate: null,
  ...changes,
});
const receipt = (changes = {}) => ({
  commandKey: 'fixture-01',
  purchaseDate: '2026-12-09',
  supplierId: 5,
  referenceNo: '',
  status: 'Pending',
  kind: 'Reguler',
  terms: 'Cash',
  dueDate: null,
  note: '',
  supplierTaxInvoice: false,
  headerDiscount: noDiscount,
  headerCharges: noCharges,
  lines: [line()],
  ...changes,
});
const taxRatesBps = new Map([[1, 0], [2, 1100]]);
const fixture = { taxRatesBps, fixturePolicy: PURCHASE_FIXTURE_POLICY };

test('purchase money is exact at the sen boundary and distinguishes absence from zero', () => {
  assert.equal(parsePurchaseMoney('0.00'), 0);
  assert.equal(parsePurchaseMoney('90071992547409.91'), Number.MAX_SAFE_INTEGER);
  assert.throws(() => parsePurchaseMoney('90071992547409.92'), { code: 'MONEY_OVERFLOW' });
  for (const value of [null, NaN, 0, '-0', '-1.00', '1e3', '1.001', '1,25', ' 1', '01']) {
    assert.throws(() => parsePurchaseMoney(value), PurchaseError);
  }
});

test('pack counts resolve to integer base units with explicit matching snapshots', () => {
  assert.equal(resolvePurchaseQuantity({ quantity: 7, unitsPerPack: 12 }), 7);
  assert.equal(resolvePurchaseQuantity({ packCount: 2, unitsPerPack: 12 }), 24);
  assert.equal(resolvePurchaseQuantity({ quantity: 24, packCount: 2, unitsPerPack: 12 }), 24);
  for (const invalid of [
    { unitsPerPack: 1 },
    { quantity: 0, unitsPerPack: 1 },
    { quantity: 1, unitsPerPack: 0 },
    { quantity: 25, packCount: 2, unitsPerPack: 12 },
    { packCount: 0.5, unitsPerPack: 12 },
  ]) {
    assert.throws(() => resolvePurchaseQuantity(invalid), { code: 'INVALID_QUANTITY' });
  }
  assert.throws(() => resolvePurchaseQuantity({ packCount: 2_147_483_647, unitsPerPack: 2 }), { code: 'QUANTITY_OVERFLOW' });
});

test('strict save parsing rejects extra authority, malformed fields and duplicate line identities', () => {
  assert.equal(parsePurchaseCommandKey('Example_key-12'), 'Example_key-12');
  assert.throws(() => parsePurchaseCommandKey('tooFew'), { code: 'INVALID_INPUT', field: 'commandKey' });
  const parsed = parseSavePurchase(receipt({ lines: [line({ quantity: undefined, packCount: 2, unitsPerPack: 12 })] }));
  assert.equal(parsed.lines[0].unitPrice, '1000.00');
  assert.equal(resolvePurchaseQuantity(parsed.lines[0]), 24);
  for (const raw of [
    receipt({ companyId: 2 }),
    receipt({ totalSen: 1 }),
    receipt({ referenceNo: 'a'.repeat(51) }),
    receipt({ purchaseDate: '2026-02-30' }),
    receipt({ status: 'Cancelled' }),
    receipt({ lines: [line(), line()] }),
    receipt({ lines: [line({ taxId: 0 })] }),
    receipt({ lines: [line({ taxRate: 11 })] }),
    receipt({ lines: [line({ unitPrice: null })] }),
    receipt({ lines: [line({ discount: { kind: 'percent', value: '100.01' } })] }),
    receipt({ lines: Array.from({ length: 201 }, (_, i) => line({ clientLineId: String(i) })) }),
  ]) {
    assert.throws(() => parseSavePurchase(raw), PurchaseError);
  }
});

test('line identity ignores entered quantity and decimal spelling but retains distinct purchase attributes', () => {
  const identity = purchaseLineIdentity(line());
  assert.equal(purchaseLineIdentity(line({ quantity: 2, clientLineId: 'other', unitPrice: '1000.00' })), identity);
  for (const changes of [
    { itemId: 8 },
    { unitPrice: '1000.01' },
    { unitsPerPack: 12 },
    { packCount: 1 },
    { taxId: 2 },
    { taxType: 'Exclusive' },
    { expiryDate: '2027-01-01' },
    { discount: { kind: 'percent', value: '0' } },
    { sellingPriceUpdate: { unitPrice: '1000.00' } },
  ]) {
    assert.notEqual(purchaseLineIdentity(line(changes)), identity);
  }
});

test('simple no-tax totals are derived from base units and explicit prices', () => {
  const totals = calculatePurchase(receipt({
    lines: [line({ quantity: 25 })],
  }), { taxRatesBps });
  assert.equal(totals.totalSen, 2_500_000);
  assert.equal(totals.lines[0].unitPriceSen, 100_000);
  assert.equal(totals.lines[0].quantity, 25);
});

test('candidate header percent discount fixes the reproduced 1000 with 10 percent case', () => {
  const totals = calculatePurchase(receipt({
    headerDiscount: { kind: 'percent', value: '10' },
  }), fixture);
  assert.equal(totals.headerDiscountSen, 10_000);
  assert.equal(totals.totalSen, 90_000);
});

test('candidate applies a fixed extended-line discount exactly once', () => {
  const totals = calculatePurchase(receipt({
    lines: [line({ quantity: 2, discount: { kind: 'fixed', value: '150' } })],
  }), fixture);
  assert.equal(totals.grossSen, 200_000);
  assert.equal(totals.lineDiscountSen, 15_000);
  assert.equal(totals.lines[0].totalSen, 185_000);
  assert.equal(totals.totalSen, 185_000);
});

test('candidate taxes discounted inclusive and exclusive lines and rounds once at the final Rupiah boundary', () => {
  const discount = { kind: 'percent', value: '10' };
  const totals = calculatePurchase(receipt({
    lines: [
      line({ taxId: 2, taxType: 'Inclusive', discount }),
      line({ taxId: 2, taxType: 'Exclusive', discount, clientLineId: 'line-2' }),
    ],
    headerDiscount: { kind: 'percent', value: '10' },
    headerCharges: { amount: '10.50', taxId: 2 },
  }), fixture);
  assert.deepEqual(totals.lines.map(({ taxSen, totalSen }) => [taxSen, totalSen]), [[8_919, 90_000], [9_900, 99_900]]);
  assert.equal(totals.subtotalSen, 180_000);
  assert.equal(totals.headerDiscountSen, 18_000);
  assert.equal(totals.headerChargeSen, 1_050);
  assert.equal(totals.headerTaxSen, 116);
  assert.equal(totals.taxSen, 18_935);
  assert.equal(totals.unroundedTotalSen, 173_066);
  assert.equal(totals.roundingSen, 34);
  assert.equal(totals.totalSen, 173_100);
});

test('unresolved financial choices require explicit synthetic fixture policy', () => {
  for (const input of [
    receipt({ lines: [line({ unitPrice: '0.00' })] }),
    receipt({ lines: [line({ unitPrice: '1.01' })] }),
    receipt({ lines: [line({ taxId: 2 })] }),
    receipt({ lines: [line({ discount: { kind: 'percent', value: '10' } })] }),
    receipt({ headerDiscount: { kind: 'fixed', value: '1' } }),
    receipt({ headerCharges: { amount: '1', taxId: null } }),
  ]) {
    assert.throws(() => calculatePurchase(input, { taxRatesBps }), { code: 'UNSUPPORTED_POLICY' });
  }
  assert.throws(() => calculatePurchase(receipt()), { code: 'INVALID_INPUT', field: 'lines.0.taxId' });
  assert.throws(() => calculatePurchase(receipt({
    lines: [line({ unitPrice: '0' })],
  }), fixture), { code: 'UNSUPPORTED_POLICY' });
  const freeGoodsFixture = { ...fixture, fixturePolicy: { ...PURCHASE_FIXTURE_POLICY, allowZeroPrice: true } };
  assert.equal(calculatePurchase(receipt({ lines: [line({ unitPrice: '0' })] }), freeGoodsFixture).totalSen, 0);
  assert.throws(() => calculatePurchase(receipt({ lines: [line({ unitPrice: null })] }), freeGoodsFixture), {
    code: 'INVALID_INPUT',
    field: 'lines.0.unitPrice',
  });
});

test('calculation rejects excess discounts and multiplication or final currency overflow', () => {
  assert.throws(() => calculatePurchase(receipt({
    lines: [line({ discount: { kind: 'fixed', value: '1000.01' } })],
  }), fixture), { code: 'INVALID_INPUT', field: 'lines.0.discount.value' });
  assert.throws(() => calculatePurchase(receipt({
    lines: [line({ unitPrice: '90071992547409.91', quantity: 2 })],
  }), fixture), { code: 'MONEY_OVERFLOW' });
  assert.throws(() => calculatePurchase(receipt({
    lines: [line({ unitPrice: '90071992547409.91' })],
  }), fixture), { code: 'MONEY_OVERFLOW' });
  const exactFixture = { ...fixture, fixturePolicy: { ...PURCHASE_FIXTURE_POLICY, finalRounding: 'none' } };
  assert.equal(calculatePurchase(receipt({
    lines: [line({ unitPrice: '90071992547409.91' })],
  }), exactFixture).totalSen, Number.MAX_SAFE_INTEGER);
});

test('lifecycle permits nonposting edits and explicit receiving/correction without reopening Received', () => {
  for (const status of ['Pending', 'Ordered', 'Received']) assert.doesNotThrow(() => assertPurchaseTransition(null, status));
  for (const status of ['Pending', 'Ordered']) {
    for (const next of ['Pending', 'Ordered']) assert.doesNotThrow(() => assertPurchaseTransition(status, next));
    assert.doesNotThrow(() => assertPurchaseTransition(status, 'Received', 'receive'));
    assert.throws(() => assertPurchaseTransition(status, 'Received'), { code: 'INVALID_TRANSITION' });
    assert.throws(() => assertPurchaseTransition('Received', status, 'correct'), { code: 'INVALID_TRANSITION' });
  }
  assert.doesNotThrow(() => assertPurchaseTransition('Received', 'Received', 'correct'));
  assert.throws(() => assertPurchaseTransition('Received', 'Received', 'receive'), { code: 'INVALID_TRANSITION' });
  assert.throws(() => assertPurchaseTransition('Received', 'Received'), { code: 'INVALID_TRANSITION' });
  assert.throws(() => assertPurchaseTransition(null, 'Cancelled'), { code: 'INVALID_TRANSITION' });
});

test('stock deltas are sorted per item and use only changes to eligible received net base units', () => {
  const oldLines = [
    { itemId: 7, quantity: 25, returnedQuantity: 2 },
    { itemId: 9, quantity: 3 },
  ];
  const newLines = [
    { itemId: 8, quantity: 2 },
    { itemId: 7, quantity: 20, returnedQuantity: 2 },
    { itemId: 7, quantity: 10 },
  ];
  assert.deepEqual(purchaseStockDeltas({ status: 'Ordered', lines: oldLines }, { status: 'Pending', lines: newLines }), []);
  assert.deepEqual(purchaseStockDeltas(null, { status: 'Received', lines: oldLines, stockEligible: false }), []);
  assert.deepEqual(purchaseStockDeltas({ status: 'Received', lines: oldLines }, { status: 'Received', lines: newLines }), [
    { itemId: 7, delta: 5 },
    { itemId: 8, delta: 2 },
    { itemId: 9, delta: -3 },
  ]);
  assert.throws(() => purchaseStockDeltas(null, {
    status: 'Received', lines: [{ itemId: 7, quantity: 1, returnedQuantity: 2 }],
  }), { code: 'RETURN_QUANTITY_EXCEEDED' });
  assert.throws(() => purchaseStockDeltas(null, {
    status: 'Received', lines: [{ itemId: 7, quantity: 2_147_483_647 }, { itemId: 7, quantity: 1 }],
  }), { code: 'QUANTITY_OVERFLOW' });
});
