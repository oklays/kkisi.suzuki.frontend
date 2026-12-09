import {
  MAX_PURCHASE_LINES,
  PURCHASE_TAX_TYPES,
  PurchaseError,
  parsePurchaseMoney,
  purchaseDiscountValue,
  purchaseId,
  resolvePurchaseQuantity,
  type PurchaseDiscount,
  type PurchaseLineInput,
  type SavePurchase,
} from './contracts.ts';

const BASIS_POINTS = 10_000;
const SEN_PER_RUPIAH = 100;

type PurchaseCalculationInput = Pick<SavePurchase, 'headerDiscount' | 'headerCharges'> & {
  lines: readonly PurchaseLineInput[];
};

export type PurchaseFixturePolicy = {
  readonly mode: 'synthetic-fixture';
  readonly fractionalSen: 'half-up';
  readonly finalRounding: 'none' | 'ceil-rupiah';
  readonly allowZeroPrice: boolean;
};

/** Candidate financial rules for the comparison fixtures in D-03, pending approval. */
export const PURCHASE_FIXTURE_POLICY: PurchaseFixturePolicy = Object.freeze({
  mode: 'synthetic-fixture',
  fractionalSen: 'half-up',
  finalRounding: 'ceil-rupiah',
  allowZeroPrice: false,
});

export type PurchaseCalculationOptions = {
  taxRatesBps?: ReadonlyMap<number, number>;
  fixturePolicy?: PurchaseFixturePolicy;
};

export type PurchaseLineTotals = {
  clientLineId: string;
  itemId: number;
  quantity: number;
  unitsPerPack: number;
  unitPriceSen: number;
  grossSen: number;
  discountSen: number;
  netSen: number;
  taxRateBps: number;
  taxSen: number;
  exclusiveTaxSen: number;
  totalSen: number;
};

export type PurchaseTotals = {
  grossSen: number;
  lineDiscountSen: number;
  subtotalSen: number;
  lineTaxSen: number;
  headerDiscountSen: number;
  headerChargeSen: number;
  headerTaxSen: number;
  taxSen: number;
  unroundedTotalSen: number;
  roundingSen: number;
  totalSen: number;
  lines: PurchaseLineTotals[];
};

function checkedSen(value: number, field: string): number {
  if (!Number.isSafeInteger(value)) throw new PurchaseError('MONEY_OVERFLOW', field);
  return value;
}

function taxRate(id: number, options: PurchaseCalculationOptions, field: string): number {
  const rate = options.taxRatesBps?.get(purchaseId(id, field));
  if (rate === undefined || !Number.isInteger(rate) || rate < 0 || rate > BASIS_POINTS) {
    throw new PurchaseError('INVALID_INPUT', field);
  }
  if (rate > 0 && !options.fixturePolicy) throw new PurchaseError('UNSUPPORTED_POLICY', field);
  return rate;
}

function proportionalSen(baseSen: number, rateBps: number, denominator: number): number {
  const divisor = BigInt(denominator);
  return Number((BigInt(baseSen) * BigInt(rateBps) + divisor / BigInt(2)) / divisor);
}

function discountSen(baseSen: number, discount: PurchaseDiscount, options: PurchaseCalculationOptions, field: string): number {
  const value = purchaseDiscountValue(discount, field);
  if (discount.kind === 'fixed' && value > baseSen) throw new PurchaseError('INVALID_INPUT', `${field}.value`);
  if (value > 0 && !options.fixturePolicy) throw new PurchaseError('UNSUPPORTED_POLICY', field);
  return discount.kind === 'fixed' ? value : proportionalSen(baseSen, value, BASIS_POINTS);
}

function calculateLine(line: PurchaseLineInput, index: number, options: PurchaseCalculationOptions): PurchaseLineTotals {
  const field = `lines.${index}`;
  const itemId = purchaseId(line.itemId, `${field}.itemId`);
  const quantity = resolvePurchaseQuantity(line, field);
  const unitPriceSen = parsePurchaseMoney(line.unitPrice, `${field}.unitPrice`);
  if (unitPriceSen === 0 && !options.fixturePolicy?.allowZeroPrice) {
    throw new PurchaseError('UNSUPPORTED_POLICY', `${field}.unitPrice`);
  }
  const grossSen = checkedSen(quantity * unitPriceSen, field);
  const lineDiscountSen = discountSen(grossSen, line.discount, options, `${field}.discount`);
  const netSen = grossSen - lineDiscountSen;
  const taxRateBps = taxRate(line.taxId, options, `${field}.taxId`);
  if (!PURCHASE_TAX_TYPES.includes(line.taxType)) throw new PurchaseError('INVALID_INPUT', `${field}.taxType`);
  const inclusive = line.taxType === 'Inclusive';
  const denominator = inclusive ? BASIS_POINTS + taxRateBps : BASIS_POINTS;
  const taxSen = proportionalSen(netSen, taxRateBps, denominator);
  const exclusiveTaxSen = inclusive ? 0 : taxSen;
  return {
    clientLineId: line.clientLineId,
    itemId,
    quantity,
    unitsPerPack: line.unitsPerPack,
    unitPriceSen,
    grossSen,
    discountSen: lineDiscountSen,
    netSen,
    taxRateBps,
    taxSen,
    exclusiveTaxSen,
    totalSen: checkedSen(netSen + exclusiveTaxSen, field),
  };
}

export function calculatePurchase(input: PurchaseCalculationInput, options: PurchaseCalculationOptions = {}): PurchaseTotals {
  if (options.fixturePolicy && (
    options.fixturePolicy.mode !== 'synthetic-fixture' || options.fixturePolicy.fractionalSen !== 'half-up' ||
    !['none', 'ceil-rupiah'].includes(options.fixturePolicy.finalRounding) ||
    typeof options.fixturePolicy.allowZeroPrice !== 'boolean'
  )) throw new PurchaseError('UNSUPPORTED_POLICY');
  if (input.lines.length < 1 || input.lines.length > MAX_PURCHASE_LINES) throw new PurchaseError('INVALID_INPUT', 'lines');
  const lines = input.lines.map((line, index) => calculateLine(line, index, options));
  const sum = (key: 'grossSen' | 'discountSen' | 'netSen' | 'taxSen' | 'exclusiveTaxSen'): number =>
    lines.reduce((total, line) => checkedSen(total + line[key], key), 0);
  const grossSen = sum('grossSen');
  const lineDiscountSen = sum('discountSen');
  const subtotalSen = sum('netSen');
  const lineTaxSen = sum('taxSen');
  const exclusiveTaxSen = sum('exclusiveTaxSen');
  // The candidate header discount applies to the discounted line subtotal, with exclusive tax kept outside that base.
  const headerDiscountSen = discountSen(subtotalSen, input.headerDiscount, options, 'headerDiscount');
  const headerChargeSen = parsePurchaseMoney(input.headerCharges.amount, 'headerCharges.amount');
  if (headerChargeSen > 0 && !options.fixturePolicy) throw new PurchaseError('UNSUPPORTED_POLICY', 'headerCharges.amount');
  const headerTaxRate = input.headerCharges.taxId === null ? 0 : taxRate(input.headerCharges.taxId, options, 'headerCharges.taxId');
  const headerTaxSen = proportionalSen(headerChargeSen, headerTaxRate, BASIS_POINTS);
  const taxSen = checkedSen(lineTaxSen + headerTaxSen, 'taxSen');
  const unroundedTotalSen = checkedSen(subtotalSen - headerDiscountSen + exclusiveTaxSen + headerChargeSen + headerTaxSen, 'totalSen');
  const remainder = unroundedTotalSen % SEN_PER_RUPIAH;
  if (remainder && !options.fixturePolicy) throw new PurchaseError('UNSUPPORTED_POLICY', 'roundingSen');
  const roundingSen = remainder && options.fixturePolicy?.finalRounding === 'ceil-rupiah' ? SEN_PER_RUPIAH - remainder : 0;
  return {
    grossSen,
    lineDiscountSen,
    subtotalSen,
    lineTaxSen,
    headerDiscountSen,
    headerChargeSen,
    headerTaxSen,
    taxSen,
    unroundedTotalSen,
    roundingSen,
    totalSen: checkedSen(unroundedTotalSen + roundingSen, 'totalSen'),
    lines,
  };
}
