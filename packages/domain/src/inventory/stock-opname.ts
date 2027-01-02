import { toMinorUnits } from '../money/money.ts';

export type InventoryErrorCode = 'INVALID_INPUT' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'CSRF' | 'NOT_FOUND' | 'STOCK_LOCKED' | 'STOCK_CHANGED' | 'DOCUMENT_IMMUTABLE' | 'EMPTY_DOCUMENT' | 'NAME_EXISTS' | 'REQUEST_CONFLICT' | 'WRITE_NOT_CONFIGURED' | 'INVENTORY_UNAVAILABLE';
export class InventoryError extends Error {
  readonly code: InventoryErrorCode;
  constructor(code: InventoryErrorCode) { super(code); this.name = 'InventoryError'; this.code = code; }
}
export type Warehouse = { id: number; name: string; mobile: string; email: string; status: 0 | 1 };
export type StockOpname = { id: number; docNo: string; period: string; startDate: string | null; endDate: string | null; status: 0 | 1; remarks: string; createdBy: string; managed: boolean };
export type StockOpnameLine = { itemId: number; name: string; barcode: string; systemQty: number; actualQty: number; adjustmentQty: number; purchasePrice: string; subtotal: string; note: string };
export type StockOpnameDetail = { document: StockOpname; lines: StockOpnameLine[] };
export type InventoryItem = { id: number; name: string; barcode: string; stock: number; locked: boolean };
export type StockOpnameCreate = { requestKey: string; period: string; startDate: string; endDate: string; remarks: string };
export type StockOpnameCountMode = 'set' | 'add';
export type StockOpnameCount = { id: number; itemId: number; actualQty: number; note: string; mode: StockOpnameCountMode };
export type WarehouseInput = Omit<Warehouse, 'id'> & { id?: number };
const fail = (): never => { throw new InventoryError('INVALID_INPUT'); };
const int = (value: unknown, min: number, max = 2147483647): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return fail();
  return value;
};
export const inventoryId = (value: unknown): number => int(value, 1);
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
};
const text = (value: unknown, max: number, required = false): string => {
  if (typeof value !== 'string' || value.length > max) return fail();
  const result = value.trim();
  if (required && !result) return fail();
  return result;
};
const date = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1000-01-01' || value > '9999-12-31') return fail();
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return fail();
  return value;
};
export function parseStockOpnameCreate(value: unknown): StockOpnameCreate {
  const v = object(value);
  if (typeof v.requestKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v.requestKey)) return fail();
  const startDate = date(v.startDate), endDate = date(v.endDate);
  if (startDate > endDate) return fail();
  return { requestKey: v.requestKey.toLowerCase(), period: text(v.period, 50, true), startDate, endDate, remarks: text(v.remarks, 1000) };
}
export function parseStockOpnameCount(value: unknown): StockOpnameCount {
  const v = object(value);
  if (v.mode !== undefined && v.mode !== 'set' && v.mode !== 'add') return fail();
  return { id: inventoryId(v.id), itemId: inventoryId(v.itemId), actualQty: int(v.actualQty, 0), note: text(v.note, 1000), mode: v.mode === 'add' ? 'add' : 'set' };
}

/** Legacy roles 1-3 (Administrator, Admin Koperasi, Kepala Toko) may approve any managed draft in scope; roles above that (Kasir Toko) may not. */
export const INVENTORY_SUPERVISOR_MAX_ROLE_ID = 3;
export const canSuperviseInventory = (roleId: number): boolean => Number.isInteger(roleId) && roleId >= 1 && roleId <= INVENTORY_SUPERVISOR_MAX_ROLE_ID;

/** Locked (write) documents hold at most this many product lines; the legacy whole-store documents reach 1,681. */
export const MAX_STOCK_OPNAME_LINES = 5000;
export type StockOpnameImportRow = { line: number; barcode: string; actualQty: number; note: string };
export type StockOpnameImportIssueReason = 'INVALID_ROW' | 'DUPLICATE_BARCODE' | 'UNKNOWN_BARCODE' | 'AMBIGUOUS_BARCODE' | 'ITEM_INACTIVE' | 'STOCK_LOCKED' | 'STOCK_CHANGED' | 'TOO_MANY_LINES';
export type StockOpnameImportIssue = { line: number; barcode: string; reason: StockOpnameImportIssueReason };
export type StockOpnameImport = { id: number; dryRun: boolean; rows: StockOpnameImportRow[] };
export type StockOpnameImportResult = { accepted: number; issues: StockOpnameImportIssue[]; issuesTruncated: boolean; detail?: StockOpnameDetail };
export const MAX_IMPORT_ISSUES = 100;
export function parseStockOpnameImport(value: unknown): StockOpnameImport {
  const v = object(value);
  if (typeof v.dryRun !== 'boolean' || !Array.isArray(v.rows) || v.rows.length < 1 || v.rows.length > MAX_STOCK_OPNAME_LINES) return fail();
  const rows = v.rows.map((raw): StockOpnameImportRow => {
    const r = object(raw);
    return { line: int(r.line, 1, 1000000), barcode: text(r.barcode, 50, true), actualQty: int(r.actualQty, 0), note: text(r.note, 1000) };
  });
  return { id: inventoryId(v.id), dryRun: v.dryRun, rows };
}
export type CountCsvIssue = { line: number; reason: 'MISSING_BARCODE' | 'INVALID_QTY' | 'NOTE_TOO_LONG' | 'BARCODE_TOO_LONG' | 'TOO_MANY_ROWS' };
export type CountCsvResult = { rows: StockOpnameImportRow[]; issues: CountCsvIssue[] };
function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = []; let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) { if (ch === '"') { if (line[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) { cells.push(cell); cell = ''; }
    else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}
/** Reads a count sheet: barcode, physical quantity, optional note. Delimiter (comma, semicolon or tab) and an optional header row are detected. */
export function parseCountCsv(input: string): CountCsvResult {
  const lines = input.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const sample = lines.find((l) => l.trim() !== '') ?? '';
  const delimiter = [';', '\t', ','].map((d) => [d, sample.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: StockOpnameImportRow[] = [], issues: CountCsvIssue[] = [];
  let first = true;
  lines.forEach((raw, index) => {
    if (raw.trim() === '') return;
    const [barcode = '', qty = '', ...rest] = splitCsvLine(raw, delimiter), note = rest.join(delimiter).trim();
    // A first row is a title row only when its quantity cell is words ("qty", "jumlah"); anything containing a digit is data and must be a valid number.
    const header = first && qty !== '' && !/\d/.test(qty); first = false;
    if (header) return;
    const line = index + 1;
    if (rows.length + issues.length >= MAX_STOCK_OPNAME_LINES) { if (!issues.some((i) => i.reason === 'TOO_MANY_ROWS')) issues.push({ line, reason: 'TOO_MANY_ROWS' }); return; }
    if (!barcode) issues.push({ line, reason: 'MISSING_BARCODE' });
    else if (barcode.length > 50) issues.push({ line, reason: 'BARCODE_TOO_LONG' });
    else if (!/^\d{1,9}$/.test(qty)) issues.push({ line, reason: 'INVALID_QTY' });
    else if (note.length > 1000) issues.push({ line, reason: 'NOTE_TOO_LONG' });
    else rows.push({ line, barcode, actualQty: Number(qty), note });
  });
  return { rows, issues };
}
/** Spreadsheet-safe CSV cell: quotes the value and neutralises a leading formula character. */
export function csvCell(value: string | number): string {
  const text = String(value), safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export function parseWarehouse(value: unknown): WarehouseInput {
  const v = object(value), email = text(v.email, 100);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail();
  return { ...(v.id === undefined ? {} : { id: inventoryId(v.id) }), name: text(v.name, 100, true), mobile: text(v.mobile, 20), email, status: int(v.status, 0, 1) as 0 | 1 };
}
/**
 * Stock after approving a counted line. While the product stayed locked this is the physical count. When another application
 * moved the stock after the count, the variance is applied to the current stock so later receipts and sales survive.
 * A surplus is first matched with later receipts: goods already on the shelf but entered late would otherwise count twice.
 */
export function stockAfterCount(currentStock: number, systemQty: number, actualQty: number): number {
  int(currentStock, -2147483648); int(systemQty, -2147483648); int(actualQty, 0);
  const variance = actualQty - systemQty, moved = currentStock - systemQty;
  const applied = variance > 0 && moved > 0 ? Math.max(0, variance - moved) : variance;
  return int(Math.max(0, currentStock + applied), 0);
}
export function calculateStockCount(systemQty: number, actualQty: number, purchasePrice: string): { adjustmentQty: number; subtotal: string } {
  int(systemQty, -2147483648); int(actualQty, 0);
  const adjustmentQty = int(actualQty - systemQty, -2147483648);
  let price: number;
  try { price = toMinorUnits(purchasePrice); } catch { return fail(); }
  if (price < 0) return fail();
  // Legacy SO subtotal is the physical stock valuation; the signed difference belongs to the audit qty.
  const total = price * actualQty;
  if (!Number.isSafeInteger(total)) return fail();
  const absolute = Math.abs(total);
  const subtotal = `${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
  // Safe integer sen can still lose a cent in legacy DOUBLE(18,2); reject before persisting an unapprovable count.
  if (Number(subtotal).toFixed(2) !== subtotal) return fail();
  return { adjustmentQty, subtotal };
}
