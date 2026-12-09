import {
  parsePurchaseCommandKey,
  parseSavePurchase,
  PurchaseError,
  type PurchaseCommandResult,
  type PurchaseContext,
  type SavePurchase,
} from '@koperasi/domain/purchase';
import { toMinorUnits } from '@koperasi/domain/money';

type Revision = { purchaseId: number; commandKey: string; expectedVersion: number; reason: string };
export type PurchaseCommand =
  | { operation: 'create'; input: SavePurchase }
  | { operation: 'edit' | 'receive' | 'correct'; purchaseId: number; reason: string; input: SavePurchase }
  | ({ operation: 'payment'; method: string; date: string; amountSen: number; note: string } & Revision)
  | ({ operation: 'return'; date: string; lines: { lineId: number; quantity: number }[] } & Revision)
  | ({ operation: 'cancel'; date: string } & Revision);

export type PurchaseOperation = PurchaseCommand['operation'];

export interface PurchaseCommandRepository {
  execute(ctx: PurchaseContext, command: PurchaseCommand, now: Date): Promise<PurchaseCommandResult>;
  result(ctx: PurchaseContext, commandKey: string): Promise<{ operation: PurchaseOperation; permissions: string[]; result: PurchaseCommandResult } | null>;
}

export class PurchaseCommandError extends Error {
  readonly code: string;
  readonly field?: string;
  constructor(code: string, field?: string) {
    super(code);
    this.code = code;
    this.field = field;
  }
}

function invalid(field: string): never {
  throw new PurchaseCommandError('INVALID_INPUT', field);
}

function object(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('command');
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!keys.includes(key)) invalid(key);
  return body;
}

function id(raw: unknown, field: string): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1 || raw > 2_147_483_647) invalid(field);
  return raw;
}

function string(raw: unknown, field: string, limit: number, required = true): string {
  if (typeof raw !== 'string') invalid(field);
  const value = raw.trim();
  if ((!value && required) || value.length > limit || /[\u0000-\u0008\u000b-\u001f]/u.test(value)) invalid(field);
  return value;
}

function date(raw: unknown): string {
  const value = string(raw, 'date', 10);
  const parsed = new Date(value + 'T00:00:00Z');
  if (!/^20\d{2}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid('date');
  return value;
}

function amount(raw: unknown): number {
  if (typeof raw !== 'string' || !/^\d+(?:\.\d{1,2})?$/u.test(raw)) invalid('amount');
  let parsed: number;
  try { parsed = toMinorUnits(raw); } catch { invalid('amount'); }
  if (parsed <= 0) invalid('amount');
  return parsed;
}

export function parsePurchaseCommand(raw: unknown): PurchaseCommand {
  const operation = raw && typeof raw === 'object' && 'operation' in raw ? raw.operation : null;
  if (operation === 'create') {
    const body = object(raw, ['operation', 'input']);
    const input = parseSavePurchase(body.input);
    if (input.expectedVersion !== undefined) invalid('expectedVersion');
    return { operation, input };
  }
  if (operation === 'edit' || operation === 'receive' || operation === 'correct') {
    const body = object(raw, ['operation', 'purchaseId', 'reason', 'input']);
    const input = parseSavePurchase(body.input);
    id(input.expectedVersion, 'expectedVersion');
    if ((operation === 'edit') === (input.status === 'Received')) invalid('status');
    return { operation, purchaseId: id(body.purchaseId, 'purchaseId'), reason: string(body.reason, 'reason', 2000), input };
  }
  const common = ['operation', 'purchaseId', 'commandKey', 'expectedVersion', 'reason', 'date'];
  if (operation !== 'payment' && operation !== 'return' && operation !== 'cancel') invalid('operation');
  const body = object(raw, [...common, ...(operation === 'payment' ? ['method', 'amount', 'note'] : operation === 'return' ? ['lines'] : [])]);
  const revision = {
    purchaseId: id(body.purchaseId, 'purchaseId'),
    commandKey: parsePurchaseCommandKey(body.commandKey),
    expectedVersion: id(body.expectedVersion, 'expectedVersion'),
    reason: string(body.reason, 'reason', 2000),
    date: date(body.date),
  };
  if (operation === 'payment') return { operation, ...revision, method: string(body.method, 'method', 50), amountSen: amount(body.amount), note: string(body.note, 'note', 2000, false) };
  if (operation === 'cancel') return { operation, ...revision };
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 200) invalid('lines');
  const lines = body.lines.map((rawLine) => {
    const line = object(rawLine, ['lineId', 'quantity']);
    return { lineId: id(line.lineId, 'lineId'), quantity: id(line.quantity, 'quantity') };
  }).sort((a, b) => a.lineId - b.lineId);
  if (new Set(lines.map((line) => line.lineId)).size !== lines.length) invalid('lines');
  return { operation, ...revision, lines };
}

export function purchaseCommandPermissions(command: PurchaseCommand): string[] {
  const slugs = ['purchase_view'];
  switch (command.operation) {
    case 'create':
      slugs.push('purchase_add');
      if (command.input.status === 'Received') slugs.push('purchase_edit');
      break;
    case 'edit':
    case 'receive':
    case 'correct': slugs.push('purchase_edit'); break;
    case 'return': slugs.push('purchase_return_add'); break;
    case 'payment': slugs.push('purchase_payment_add'); break;
    case 'cancel': slugs.push('purchase_delete'); break;
  }
  if ('input' in command) {
    if (command.input.initialPayment) slugs.push('purchase_payment_add');
    if (command.input.lines.some((line) => line.sellingPriceUpdate)) slugs.push('items_edit');
  }
  return slugs;
}

export function purchaseCommandKey(command: PurchaseCommand): string {
  return 'input' in command ? command.input.commandKey : command.commandKey;
}

export function isPurchaseInputError(error: unknown): error is PurchaseError | PurchaseCommandError {
  return error instanceof PurchaseError || error instanceof PurchaseCommandError;
}
