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
  readonly mode: 'synthetic-fixture' | 'baseline-v1';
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

/**
 * D-03 baseline v1, authorized for development and staging on 9 December 2026 (BUSINESS_RULES_FINAL.md):
 * exact sen arithmetic, half-up at every proportional step, line discount before line tax, header discount on the
 * discounted line subtotal with exclusive tax outside its base, untaxed or taxed other charges, then one ceiling to
 * whole Rupiah. Every document records this mode so later rule changes never reinterpret posted amounts.
 */
export const PURCHASE_BASELINE_POLICY_V1: PurchaseFixturePolicy = Object.freeze({
  mode: 'baseline-v1',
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
    !['synthetic-fixture', 'baseline-v1'].includes(options.fixturePolicy.mode) || options.fixturePolicy.fractionalSen !== 'half-up' ||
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

function floorDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator !== BigInt(0) && (numerator < BigInt(0)) !== (denominator < BigInt(0)) ? quotient - BigInt(1) : quotient;
}

/**
 * Splits a document total over its lines in proportion to each line total (largest remainder, earlier line first on
 * ties), so header discount, charges, header tax and rounding belong to exactly one line each and the parts always
 * add up to the total. Lines with no value share by quantity only when every line total is zero.
 */
export function allocatePurchaseTotal(totalSen: number, lines: readonly { totalSen: number; quantity: number }[]): number[] {
  if (!Number.isSafeInteger(totalSen) || !lines.length) throw new PurchaseError('INVALID_INPUT', 'totalSen');
  const byValue = lines.some((line) => line.totalSen > 0);
  const weights = lines.map((line) => BigInt(byValue ? line.totalSen : line.quantity));
  if (weights.some((weight) => weight < BigInt(0))) throw new PurchaseError('INVALID_INPUT', 'lines');
  const whole = weights.reduce((sum, weight) => sum + weight, BigInt(0));
  if (whole === BigInt(0)) throw new PurchaseError('INVALID_INPUT', 'lines');
  const target = BigInt(totalSen);
  const parts = weights.map((weight, index) => {
    const raw = target * weight;
    const base = floorDiv(raw, whole);
    return { index, base, remainder: raw - base * whole };
  });
  let left = target - parts.reduce((sum, part) => sum + part.base, BigInt(0));
  for (const part of [...parts].sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1))) {
    if (left <= BigInt(0)) break;
    part.base += BigInt(1);
    left -= BigInt(1);
  }
  return parts.map((part) => Number(part.base));
}

/**
 * Value of returning `returning` units of a line whose document share is `lineSen` for `quantity` units, after
 * `already` units were returned. Cumulative half-up rounding makes successive partial returns add up exactly to the
 * line share, so a full return or cancellation always nets the document to zero.
 */
export function purchaseReturnValueSen(lineSen: number, quantity: number, already: number, returning: number): number {
  if (![lineSen, quantity, already, returning].every(Number.isSafeInteger) || quantity <= 0 || already < 0 || returning <= 0 ||
    already + returning > quantity) throw new PurchaseError('RETURN_QUANTITY_EXCEEDED', 'lines');
  const share = (units: number) => {
    const denominator = BigInt(quantity);
    return floorDiv(BigInt(lineSen) * BigInt(units) * BigInt(2) + denominator, denominator * BigInt(2));
  };
  return Number(share(already + returning) - share(already));
}
