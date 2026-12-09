import Link from 'next/link';
import { formatRupiah, rupiahFromSen } from '@koperasi/domain/money/rupiah';
import type { PurchasePageInfo, PurchaseWarning } from '@koperasi/application/purchase/history';

const numberFormat = new Intl.NumberFormat('id-ID');
const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const dateTimeFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });

export function purchaseMoney(value: number | null): string {
  return formatRupiah(value === null ? null : rupiahFromSen(value));
}

export function purchaseNumber(value: number | null): string { return value === null ? '—' : numberFormat.format(value); }

export function purchaseDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '—';
}

export function purchaseTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateTimeFormat.format(date) : '—';
}

const statuses: Record<string, string> = { Pending: 'Tertunda', Ordered: 'Dipesan', Received: 'Diterima' };

export function PurchaseStatus({ status, recordStatus = 1 }: { status: string; recordStatus?: number }) {
  if (recordStatus !== 1) return <span className="purchase-status" data-state="inactive">Nonaktif</span>;
  return <span className="purchase-status" data-state={status}>{statuses[status] ?? (status || 'Tidak tersedia')}</span>;
}

const warnings: Record<PurchaseWarning, string> = {
  SUPPLIER_UNAVAILABLE: 'Data master supplier tidak tersedia. ID pada dokumen tetap ditampilkan.',
  PRODUCTS_UNAVAILABLE: 'Sebagian produk tidak lagi tersedia di master cabang. ID pada dokumen tetap ditampilkan.',
  NO_LINES: 'Dokumen ini tidak memiliki rincian produk di cabang aktif.',
  LINE_STATUS_MISMATCH: 'Status pada sebagian rincian produk berbeda dari status dokumen.',
  INVALID_LINE_UNITS: 'Sebagian kuantitas atau konversi kemasan tersimpan tidak valid.',
  MONEY_UNAVAILABLE: 'Sebagian nilai yang tersimpan tidak tersedia atau melebihi batas tampilan.',
  NEGATIVE_TOTAL: 'Total yang tersimpan bernilai negatif.',
  LEGACY_RETURN_TOTAL: 'Dokumen memiliki penanda retur. Total tersimpan dapat sudah mencakup retur.',
  POSTING_HISTORY_UNAVAILABLE: 'Riwayat posting terperinci belum tersedia.',
  STORED_TOTAL_MISMATCH: 'Subtotal dokumen berbeda dari jumlah nilai rincian yang tersimpan.',
  RETURN_QUANTITY_EXCEEDS_PURCHASE: 'Kuantitas retur tercatat melebihi pembelian untuk setidaknya satu produk.',
};

export function PurchaseWarnings({ items }: { items: readonly PurchaseWarning[] }) {
  if (items.length === 0) return null;
  return <aside className="purchase-notice" aria-label="Catatan data pembelian">
    <strong>Catatan data pembelian</strong>
    <ul>{items.map((warning) => <li key={warning}>{warnings[warning]}</li>)}</ul>
  </aside>;
}

export function PurchaseMessage({ title, text, href, linkText = 'Coba lagi' }: {
  title: string; text?: string; href?: string; linkText?: string;
}) {
  return <section className="purchase-panel purchase-message">
    <h2>{title}</h2>
    {text && <p>{text}</p>}
    {href && <Link className="purchase-button" href={href} prefetch={false}>{linkText}</Link>}
  </section>;
}

export function PurchasePaginationBar({ pagination, href, label }: {
  pagination: PurchasePageInfo; href: (page: number) => string; label: string;
}) {
  const { page, pageSize, total, hasNext } = pagination;
  const first = (page - 1) * pageSize + 1;
  return <div className="purchase-pagination">
    <p>{first <= total ? `Menampilkan ${purchaseNumber(first)}–${purchaseNumber(Math.min(page * pageSize, total))} dari ${purchaseNumber(total)}`
      : `${purchaseNumber(total)} hasil`}</p>
    <nav aria-label={label}>
      {page > 1 && <Link className="purchase-button" href={href(page - 1)} prefetch={false}>Sebelumnya</Link>}
      {page > 1 && first > total && <Link className="purchase-button" href={href(1)} prefetch={false}>Halaman pertama</Link>}
      {hasNext && <Link className="purchase-button" href={href(page + 1)} prefetch={false}>Berikutnya</Link>}
    </nav>
  </div>;
}
