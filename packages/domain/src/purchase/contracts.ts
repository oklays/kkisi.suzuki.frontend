import { toMinorUnits } from '../money/money.ts';
import { rupiahFromSen } from '../money/rupiah.ts';

export const PURCHASE_STATUSES = ['Pending', 'Ordered', 'Received'] as const;
export const PURCHASE_KINDS = ['Reguler', 'Konsinyasi'] as const;
export const PURCHASE_TERMS = ['Cash', 'Kredit'] as const;
export const PURCHASE_TAX_TYPES = ['Inclusive', 'Exclusive'] as const;
export const MAX_PURCHASE_LINES = 200;
export const MAX_PURCHASE_QUANTITY = 2_147_483_647;

export type PurchaseContext = { companyId: number; userId: number; roleId: number };
export type PurchaseStatus = typeof PURCHASE_STATUSES[number];
export type PurchaseKind = typeof PURCHASE_KINDS[number];
export type PurchaseTerms = typeof PURCHASE_TERMS[number];
export type PurchaseTaxType = typeof PURCHASE_TAX_TYPES[number];
export type MoneyInput = string;
export type PurchaseDiscount = { kind: 'fixed' | 'percent'; value: MoneyInput };
export type PurchaseHeaderCharges = { amount: MoneyInput; taxId: number | null };

export type PurchaseQuantityInput = {
  unitsPerPack: number;
} & ({ quantity: number; packCount?: number } | { quantity?: number; packCount: number });

export type PurchaseLineInput = PurchaseQuantityInput & {
  clientLineId: string;
  itemId: number;
  unitPrice: MoneyInput;
  discount: PurchaseDiscount;
  taxId: number;
  taxType: PurchaseTaxType;
  expiryDate: string | null;
  sellingPriceUpdate?: { unitPrice: MoneyInput };
};

export type PurchaseInitialPayment = { amount: MoneyInput; method: string; date: string; note: string };

export type SavePurchase = {
  commandKey: string;
  expectedVersion?: number;
  purchaseDate: string;
  supplierId: number;
  referenceNo: string;
  status: PurchaseStatus;
  kind: PurchaseKind;
  terms: PurchaseTerms;
  dueDate: string | null;
  note: string;
  supplierTaxInvoice: boolean;
  lines: PurchaseLineInput[];
  headerDiscount: PurchaseDiscount;
  headerCharges: PurchaseHeaderCharges;
  initialPayment?: PurchaseInitialPayment;
};

export type PurchaseCommandResult = {
  purchaseId: number;
  code: string;
  version: number;
  status: PurchaseStatus;
  posting: 'not-posted' | 'posted' | 'reversed';
  eventId: number;
  totalSen: number;
  replayed: boolean;
};

export type LineInput = PurchaseLineInput;
export type CommandResult = PurchaseCommandResult;

export type PurchaseErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_QUANTITY'
  | 'QUANTITY_OVERFLOW'
  | 'MONEY_OVERFLOW'
  | 'INVALID_TRANSITION'
  | 'UNSUPPORTED_POLICY'
  | 'RETURN_QUANTITY_EXCEEDED';

export class PurchaseError extends Error {
  readonly code: PurchaseErrorCode;
  readonly field?: string;

  constructor(code: PurchaseErrorCode, field?: string) {
    super(code);
    this.name = 'PurchaseError';
    this.code = code;
    this.field = field;
  }
}

const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/;
const TOKEN = /^[A-Za-z0-9_-]+$/;
const INVALID_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export function parsePurchaseMoney(value: unknown, field?: string): number {
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw new PurchaseError('INVALID_INPUT', field);
  try {
    return toMinorUnits(value);
  } catch {
    throw new PurchaseError('MONEY_OVERFLOW', field);
  }
}

export function purchaseDiscountValue(raw: PurchaseDiscount, field: string): number {
  if (raw.kind !== 'fixed' && raw.kind !== 'percent') throw new PurchaseError('INVALID_INPUT', `${field}.kind`);
  const value = parsePurchaseMoney(raw.value, `${field}.value`);
  if (raw.kind === 'percent' && value > 10_000) throw new PurchaseError('INVALID_INPUT', `${field}.value`);
  return value;
}

export function purchaseQuantity(value: unknown, field: string, minimum = 1): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    throw new PurchaseError('INVALID_QUANTITY', field);
  }
  if (value > MAX_PURCHASE_QUANTITY) throw new PurchaseError('QUANTITY_OVERFLOW', field);
  return value;
}

export function resolvePurchaseQuantity(input: { quantity?: unknown; packCount?: unknown; unitsPerPack: unknown }, field = 'line'): number {
  const factor = purchaseQuantity(input.unitsPerPack, `${field}.unitsPerPack`);
  const quantity = input.quantity === undefined ? undefined : purchaseQuantity(input.quantity, `${field}.quantity`);
  if (input.packCount === undefined) return quantity ?? purchaseQuantity(undefined, `${field}.quantity`);
  const packCount = purchaseQuantity(input.packCount, `${field}.packCount`);
  const baseUnits = purchaseQuantity(packCount * factor, `${field}.quantity`);
  if (quantity !== undefined && quantity !== baseUnits) throw new PurchaseError('INVALID_QUANTITY', `${field}.quantity`);
  return baseUnits;
}

export function purchaseLineIdentity(line: PurchaseLineInput): string {
  return JSON.stringify([
    line.itemId, line.unitsPerPack, line.packCount !== undefined, parsePurchaseMoney(line.unitPrice),
    line.discount.kind, purchaseDiscountValue(line.discount, 'discount'), line.taxId, line.taxType, line.expiryDate,
    line.sellingPriceUpdate ? parsePurchaseMoney(line.sellingPriceUpdate.unitPrice) : null,
  ]);
}

function record(value: unknown, allowed: readonly string[], field?: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PurchaseError('INVALID_INPUT', field);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new PurchaseError('INVALID_INPUT', field ? `${field}.${key}` : key);
  }
  return value as Record<string, unknown>;
}

function fieldsText(value: unknown, field: string, max: number, allowNewlines = false): string {
  if (typeof value !== 'string' || value.length > max || INVALID_TEXT.test(value) || (!allowNewlines && /[\r\n\t]/.test(value))) {
    throw new PurchaseError('INVALID_INPUT', field);
  }
  return value;
}

function token(value: unknown, field: string, min: number, max: number): string {
  const parsed = fieldsText(value, field, max);
  if (parsed.length < min || !TOKEN.test(parsed)) throw new PurchaseError('INVALID_INPUT', field);
  return parsed;
}

export function parsePurchaseCommandKey(value: unknown): string {
  return token(value, 'commandKey', 8, 128);
}

export function purchaseId(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_PURCHASE_QUANTITY) {
    throw new PurchaseError('INVALID_INPUT', field);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) throw new PurchaseError('INVALID_INPUT', field);
  return value as T;
}

function date(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) throw new PurchaseError('INVALID_INPUT', field);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new PurchaseError('INVALID_INPUT', field);
  return value;
}

function nullableDate(value: unknown, field: string): string | null {
  return value === null ? null : date(value, field);
}

function money(value: unknown, field: string): MoneyInput {
  return rupiahFromSen(parsePurchaseMoney(value, field));
}

function discount(value: unknown, field: string): PurchaseDiscount {
  const input = record(value, ['kind', 'value'], field);
  const kind = oneOf(input.kind, ['fixed', 'percent'], `${field}.kind`);
  const parsed = purchaseDiscountValue({ kind, value: input.value as MoneyInput }, field);
  return { kind, value: rupiahFromSen(parsed) };
}

function parseLine(value: unknown, index: number): PurchaseLineInput {
  const field = `lines.${index}`;
  const input = record(value, [
    'clientLineId', 'itemId', 'quantity', 'packCount', 'unitsPerPack', 'unitPrice',
    'discount', 'taxId', 'taxType', 'expiryDate', 'sellingPriceUpdate',
  ], field);
  const { quantity, packCount, unitsPerPack } = input;
  const baseUnits = resolvePurchaseQuantity({ quantity, packCount, unitsPerPack }, field);
  const sellingPriceField = `${field}.sellingPriceUpdate`;
  const sellingPrice = input.sellingPriceUpdate === undefined ? undefined : record(input.sellingPriceUpdate, ['unitPrice'], sellingPriceField);
  return {
    clientLineId: token(input.clientLineId, `${field}.clientLineId`, 1, 64),
    itemId: purchaseId(input.itemId, `${field}.itemId`),
    quantity: baseUnits,
    ...(packCount === undefined ? {} : { packCount: packCount as number }),
    unitsPerPack: unitsPerPack as number,
    unitPrice: money(input.unitPrice, `${field}.unitPrice`),
    discount: discount(input.discount, `${field}.discount`),
    taxId: purchaseId(input.taxId, `${field}.taxId`),
    taxType: oneOf(input.taxType, PURCHASE_TAX_TYPES, `${field}.taxType`),
    expiryDate: nullableDate(input.expiryDate, `${field}.expiryDate`),
    ...(sellingPrice === undefined ? {} : { sellingPriceUpdate: { unitPrice: money(sellingPrice.unitPrice, `${sellingPriceField}.unitPrice`) } }),
  };
}

function initialPayment(input: unknown): PurchaseInitialPayment {
  const raw = record(input, ['amount', 'method', 'date', 'note'], 'initialPayment');
  const method = fieldsText(raw.method, 'initialPayment.method', 50).trim();
  if (!method) throw new PurchaseError('INVALID_INPUT', 'initialPayment.method');
  return {
    amount: money(raw.amount, 'initialPayment.amount'),
    method,
    date: date(raw.date, 'initialPayment.date'),
    note: fieldsText(raw.note, 'initialPayment.note', 2000, true),
  };
}

export function parseSavePurchase(raw: unknown): SavePurchase {
  const input = record(raw, [
    'commandKey', 'expectedVersion', 'purchaseDate', 'supplierId', 'referenceNo', 'status', 'kind', 'terms',
    'dueDate', 'note', 'supplierTaxInvoice', 'lines', 'headerDiscount', 'headerCharges', 'initialPayment',
  ]);
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > MAX_PURCHASE_LINES) {
    throw new PurchaseError('INVALID_INPUT', 'lines');
  }
  const lines = input.lines.map(parseLine);
  if (new Set(lines.map((line) => line.clientLineId)).size !== lines.length) throw new PurchaseError('INVALID_INPUT', 'lines');
  if (typeof input.supplierTaxInvoice !== 'boolean') throw new PurchaseError('INVALID_INPUT', 'supplierTaxInvoice');
  const charges = record(input.headerCharges, ['amount', 'taxId'], 'headerCharges');
  return {
    commandKey: parsePurchaseCommandKey(input.commandKey),
    ...(input.expectedVersion === undefined ? {} : { expectedVersion: purchaseId(input.expectedVersion, 'expectedVersion') }),
    purchaseDate: date(input.purchaseDate, 'purchaseDate'),
    supplierId: purchaseId(input.supplierId, 'supplierId'),
    referenceNo: fieldsText(input.referenceNo, 'referenceNo', 50),
    status: oneOf(input.status, PURCHASE_STATUSES, 'status'),
    kind: oneOf(input.kind, PURCHASE_KINDS, 'kind'),
    terms: oneOf(input.terms, PURCHASE_TERMS, 'terms'),
    dueDate: nullableDate(input.dueDate, 'dueDate'),
    note: fieldsText(input.note, 'note', 2000, true),
    supplierTaxInvoice: input.supplierTaxInvoice,
    lines,
    headerDiscount: discount(input.headerDiscount, 'headerDiscount'),
    headerCharges: {
      amount: money(charges.amount, 'headerCharges.amount'),
      taxId: charges.taxId === null ? null : purchaseId(charges.taxId, 'headerCharges.taxId'),
    },
    ...(input.initialPayment === undefined ? {} : { initialPayment: initialPayment(input.initialPayment) }),
  };
}
