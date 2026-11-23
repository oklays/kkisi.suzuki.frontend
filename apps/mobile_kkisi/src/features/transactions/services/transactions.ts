import type { OrderRow, SaleRow } from '../../../server/kosipa/store.reader.ts';
import { businessMonth, dayLabel, MONTHS_SHORT, titleCase } from '../../../lib/utils/dates.ts';
import { senOf } from '../../../lib/utils/money.ts';

// Transaction history = the member's POS sales (db_sales) + smartkkisi orders (online store and PPOB). Status words are mapped
// only where their meaning is certain; anything else is shown as recorded.

export type TxKind = 'Pesanan Toko' | 'PPOB' | 'Belanja Online';
export type TxTone = 'success' | 'waiting' | 'danger' | 'muted';
export const TRANSACTION_LIMITS = { pos: 60, online: 40 };
const KEY_ORDER = new Intl.Collator('en', { numeric: true });
export type TxItem = {
  key: string; kind: TxKind; title: string; reference: string; date: string; dateIso: string; period: string; amountSen: number;
  status: string; tone: TxTone; store: string | null; payment: string | null; cashSaleId?: number; receiptCode?: string; returnedSen?: number;
};

function saleStatus(s: SaleRow): { status: string; tone: TxTone } {
  if (s.status.trim().toLowerCase() === 'final') return s.returnedAmount === undefined ? { status: 'Selesai', tone: 'success' } : { status: 'Ada retur', tone: 'waiting' };
  return { status: titleCase(s.status) || 'Status tidak tercatat', tone: 'muted' };
}
function orderStatus(o: OrderRow): { status: string; tone: TxTone } {
  const s = o.status.toLowerCase();
  if (o.inProcess) return { status: 'Diproses', tone: 'waiting' };
  if (['delivered', 'success', 'completed', 'confirmed'].includes(s)) return { status: 'Berhasil', tone: 'success' };
  if (['canceled', 'cancelled', 'failed', 'returned'].includes(s)) return { status: 'Dibatalkan', tone: 'danger' };
  if (['pending', 'processing', 'out_for_delivery'].includes(s)) return { status: 'Diproses', tone: 'waiting' };
  return { status: titleCase(o.status) || 'Status tidak tercatat', tone: 'muted' };
}

export function buildTransactions(sales: readonly SaleRow[], orders: readonly OrderRow[]): TxItem[] {
  const items: TxItem[] = [
    ...sales.map((s) => ({
      key: `s${s.id}`, kind: (s.ppob ? 'PPOB' : 'Pesanan Toko') as TxKind, title: s.ppob ? titleCase(s.ppobType) || 'PPOB' : 'Pesanan Toko',
      reference: s.ppob ? s.code : s.store ?? `Toko #${s.companyId}`, date: dayLabel(s.date), dateIso: s.date, period: recordedPeriod(s.date), amountSen: senOf(s.total),
      ...saleStatus(s), store: s.ppob ? null : s.store, payment: s.cashPos ? 'Tunai' : s.paymentType || null,
      ...(s.cashPos ? { cashSaleId: s.id, receiptCode: s.code } : {}),
      ...(s.returnedAmount === undefined ? {} : { returnedSen: senOf(s.returnedAmount) }),
    })),
    ...orders.map((o) => ({
      key: `o${o.id}`, kind: (o.ppob ? 'PPOB' : 'Belanja Online') as TxKind, title: o.ppob ? titleCase(o.ppobType) || 'PPOB' : 'Belanja Online', reference: o.code,
      date: dayLabel(o.date), dateIso: o.date, period: recordedPeriod(o.date), amountSen: senOf(o.amount), ...orderStatus(o), store: null, payment: null,
    })),
  ];
  return items.sort((a, b) => b.dateIso.localeCompare(a.dateIso) || KEY_ORDER.compare(b.key, a.key));
}

const MONTH_KEY = /^(?!9999)[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const recordedPeriod = (date: string) => MONTH_KEY.test(date.slice(0, 7)) ? date.slice(0, 7) : '';

export function transactionPeriodWindow(period: string): { from: string; toExclusive: string } {
  if (!MONTH_KEY.test(period)) throw new RangeError('INVALID_TRANSACTION_PERIOD');
  const month = businessMonth(new Date(`${period}-01T00:00:00+07:00`));
  return { from: month.start, toExclusive: month.endExclusive };
}

function parsePeriod(value: string | null): string | null {
  if (!value || MONTH_KEY.test(value)) return value;
  const legacy = /^([A-Za-z]{3}) (\d{4})$/.exec(value);
  if (!legacy) return null;
  const [, label, year] = legacy;
  const month = MONTHS_SHORT.indexOf(label) + 1;
  const key = `${year}-${String(month).padStart(2, '0')}`;
  return MONTH_KEY.test(key) ? key : null;
}

export type TxFilter = { kind: string | null; status: string | null; store: string | null; period: string | null };
export function parseTxFilter(params: Record<string, string | string[] | undefined>): TxFilter {
  const one = (k: string) => { const v = params[k] ?? ''; return typeof v === 'string' && v.length <= 255 ? v : null; };
  return { kind: one('jenis'), status: one('status'), store: one('toko'), period: parsePeriod(one('periode')) };
}
export const applyTxFilter = (items: readonly TxItem[], f: TxFilter) => Object.values(f).includes(null) ? [] : items.filter((t) =>
  (!f.kind || t.kind === f.kind) && (!f.status || t.status === f.status) && (!f.store || t.store === f.store) && (!f.period || t.period === f.period));
export function txFilterOptions(items: readonly TxItem[], selectedPeriod = '', now = new Date()) {
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const months = Array.from({ length: 12 }, (_, index) => businessMonth(now, -index).key);
  return {
    kinds: uniq(items.map((t) => t.kind)), statuses: uniq(items.map((t) => t.status)), stores: uniq(items.map((t) => t.store)),
    periods: uniq([...months, selectedPeriod, ...items.map((t) => t.period)]).sort().reverse(),
  };
}
