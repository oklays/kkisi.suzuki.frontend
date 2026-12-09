export const PURCHASE_HISTORY_STATUSES = ['Pending', 'Ordered', 'Received'] as const;
export const PURCHASE_SORTS = ['newest', 'oldest', 'code', 'supplier', 'total'] as const;
export type PurchaseHistorySort = (typeof PURCHASE_SORTS)[number];
export type PurchasePagination = { page: number; pageSize: number };
export type PurchaseQuery = PurchasePagination & {
  from: string;
  to: string;
  q: string;
  supplierId: number | null;
  status: (typeof PURCHASE_HISTORY_STATUSES)[number] | '';
  paymentStatus: string;
  kind: 'Reguler' | 'Konsinyasi' | '';
  terms: 'Cash' | 'Kredit' | '';
  sort: PurchaseHistorySort;
};
export type PurchaseLookup = { type: 'product' | 'supplier'; q: string };

export class PurchaseHistoryError extends Error {
  readonly code = 'INVALID_INPUT';
  constructor() { super('Periksa filter pembelian dan terapkan kembali pencarian.'); }
}

type QueryParams = Pick<URLSearchParams, 'keys' | 'getAll'>;
const intMax = 2_147_483_647;
const invalid = (): never => { throw new PurchaseHistoryError(); };

function allow(params: QueryParams, keys: readonly string[]) {
  for (const key of new Set(params.keys())) {
    if (!keys.includes(key) || params.getAll(key).length !== 1) invalid();
  }
}

function value(params: QueryParams, key: string, fallback = ''): string {
  return params.getAll(key)[0] ?? fallback;
}

function integer(raw: string, max: number): number {
  const parsed = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) invalid();
  return parsed;
}

export const parsePurchaseId = (raw: string): number => integer(raw, intMax);

function text(raw: string, max: number): string {
  if (/[\u0000-\u001f\u007f]/.test(raw)) invalid();
  const trimmed = raw.trim();
  if (trimmed.length > max) invalid();
  return trimmed;
}

function oneOf<T extends string>(raw: string, options: readonly T[]): T {
  const match = options.find((option) => option === raw);
  return match ?? invalid();
}

function validDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw < '1000-01-01') return false;
  const date = new Date(`${raw}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function purchaseToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (part: string) => parts.find(({ type }) => type === part)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function pagination(params: QueryParams, defaultSize: number): PurchasePagination {
  const page = integer(value(params, 'page', '1'), 100_001);
  const pageSize = integer(value(params, 'pageSize', String(defaultSize)), 100);
  if ((page - 1) * pageSize > 100_000) invalid();
  return { page, pageSize };
}

export function parsePurchasePagination(params: QueryParams, defaultSize = 50): PurchasePagination {
  allow(params, ['page', 'pageSize']);
  return pagination(params, defaultSize);
}

export function parsePurchaseQuery(params: QueryParams, now = new Date()): PurchaseQuery {
  allow(params, ['from', 'to', 'q', 'supplierId', 'status', 'paymentStatus', 'kind', 'terms', 'sort', 'page', 'pageSize']);
  const today = purchaseToday(now);
  const from = value(params, 'from', `${today.slice(0, 7)}-01`);
  const to = value(params, 'to', today);
  if (!validDate(from) || !validDate(to) || from > to) invalid();
  const supplierId = value(params, 'supplierId');
  return {
    from, to, q: text(value(params, 'q'), 100), supplierId: supplierId ? parsePurchaseId(supplierId) : null,
    status: oneOf(value(params, 'status'), ['', ...PURCHASE_HISTORY_STATUSES]),
    paymentStatus: text(value(params, 'paymentStatus'), 50),
    kind: oneOf(value(params, 'kind'), ['', 'Reguler', 'Konsinyasi']),
    terms: oneOf(value(params, 'terms'), ['', 'Cash', 'Kredit']),
    sort: oneOf(value(params, 'sort', 'newest'), PURCHASE_SORTS),
    ...pagination(params, 25),
  };
}

export function parsePurchaseLookup(params: QueryParams): PurchaseLookup {
  allow(params, ['type', 'q']);
  const q = text(value(params, 'q'), 100);
  if (!q) invalid();
  return { type: oneOf(value(params, 'type'), ['product', 'supplier']), q };
}
