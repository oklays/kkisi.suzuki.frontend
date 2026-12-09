import { xlsxDocument } from '@koperasi/domain/kosipa';
import type { PurchaseHistoryItem } from './history.ts';

/** D-07: the export never grows past what one request can build safely; a wider range must be narrowed first. */
export const PURCHASE_EXPORT_MAX_ROWS = 5000;

type Cell = string | number | null | { decimal: string };

/** Exact rupiah from integer sen, e.g. -12345 -> "-123.45"; null stays an empty cell rather than a guessed zero. */
export function senDecimal(sen: number | null): Cell {
  if (sen === null) return null;
  if (!Number.isSafeInteger(sen)) throw new RangeError('amount out of range');
  const sign = sen < 0 ? '-' : '';
  const abs = Math.abs(sen);
  return { decimal: `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}` };
}

const warningText: Record<string, string> = {
  MONEY_UNAVAILABLE: 'Nilai tidak lengkap',
  NEGATIVE_TOTAL: 'Total negatif',
  LEGACY_RETURN_TOTAL: 'Total sudah dikurangi retur',
};

/**
 * Legacy parity (Reports > Purchase, SheetJS "Excel"): store, invoice number, date, supplier code and name, payment
 * type, invoice total, paid and due. Text is neutralised against formula injection by the workbook writer; money is
 * written as exact numeric cells. A negative balance is supplier credit (H-05), never a second refund claim.
 */
export function purchaseReportRows(items: readonly PurchaseHistoryItem[], options: { pricesVisible: boolean; storeName: string }): Cell[][] {
  const money = options.pricesVisible;
  const header: Cell[] = ['No', 'Toko', 'Nomor pembelian', 'Referensi supplier', 'Tanggal', 'Kode supplier', 'Nama supplier',
    'Jenis', 'Termin', 'Status', 'Status bayar',
    ...(money ? ['Total (Rp)', 'Dibayar (Rp)', 'Sisa tagihan / kredit pemasok (Rp)'] : []), 'Catatan data'];
  const rows = items.map((item, index): Cell[] => {
    const balance = item.grandTotalSen === null || item.paidSen === null ? null : item.grandTotalSen - item.paidSen;
    return [index + 1, options.storeName, item.code, item.reference, item.date, item.supplierCode, item.supplierName,
      item.kind, item.terms, item.status, item.paymentStatus,
      ...(money ? [senDecimal(item.grandTotalSen), senDecimal(item.paidSen), senDecimal(balance)] : []),
      item.warnings.map((warning) => warningText[warning] ?? warning).join('; ') || null];
  });
  return [header, ...rows];
}

export function purchaseReportWorkbook(items: readonly PurchaseHistoryItem[], options: { pricesVisible: boolean; storeName: string }): Uint8Array {
  return xlsxDocument([{ name: 'Pembelian', rows: purchaseReportRows(items, options) }]);
}
