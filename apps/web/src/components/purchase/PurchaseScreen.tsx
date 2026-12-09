import Link from 'next/link';
import { Download, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { PURCHASE_HISTORY_STATUSES, type PurchaseQuery } from '@koperasi/domain/purchase/history';
import type { PurchasePage } from '@koperasi/application/purchase/history';
import { PURCHASE_EXPORT_MAX_ROWS } from '@koperasi/application/purchase/report-export';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import {
  PurchaseMessage, PurchasePaginationBar, PurchaseStatus, purchaseDate, purchaseMoney, purchaseNumber,
} from './PurchaseDisplay';

const statusNames = { Pending: 'Tertunda', Ordered: 'Dipesan', Received: 'Diterima' } as const;

function toURL(query: PurchaseQuery, path: string, page: number): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...query, page })) {
    if (value !== '' && value !== null) params.set(key, String(value));
  }
  return `${path}?${params}`;
}

/** The export takes the report's filters only; it always covers the whole filtered range, not the visible page. */
function exportURL(query: PurchaseQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key !== 'page' && key !== 'pageSize' && value !== '' && value !== null) params.set(key, String(value));
  }
  return `/api/purchase/report/export?${params}`;
}

export function PurchaseScreen({ query, result, report, viewPrices, viewDetail, canReport, canCreate, feedback }: {
  query: PurchaseQuery;
  result?: PurchasePage;
  report: boolean;
  viewPrices: boolean;
  viewDetail: boolean;
  canReport: boolean;
  canCreate: boolean;
  feedback?: 'invalid' | 'unavailable' | 'forbidden';
}) {
  const path = report ? '/purchase/report' : '/purchase';
  const title = report ? 'Laporan Pembelian' : 'Pembelian';
  const advanced = query.kind !== '' || query.terms !== '' || query.paymentStatus !== '' || query.supplierId !== null || query.sort !== 'newest';
  return <div className="purchase-page">
    <PageBreadcrumbs />
    <header className="purchase-heading">
      <div><h1>{title}</h1><p>{report ? 'Ringkasan dokumen pembelian untuk cabang aktif.' : 'Periksa dokumen supplier dan barang yang diterima di cabang aktif.'}</p></div>
      <div className="purchase-actions">
        {!report && canReport && <Link className="purchase-button" href={toURL(query, '/purchase/report', 1)} prefetch={false}>Laporan Pembelian</Link>}
        {!report && canCreate && <Link className="purchase-button purchase-button-primary" href="/purchase/new" prefetch={false}><Plus size={17} aria-hidden="true" />Buat Pembelian</Link>}
        {report && result && result.pagination.total > 0 && (result.pagination.total <= PURCHASE_EXPORT_MAX_ROWS
          ? <a className="purchase-button" href={exportURL(query)} download><Download size={17} aria-hidden="true" />Unduh Excel</a>
          : <p className="purchase-export-limit">Lebih dari {PURCHASE_EXPORT_MAX_ROWS.toLocaleString('id-ID')} dokumen. Persempit rentang tanggal untuk mengunduh Excel.</p>)}
      </div>
    </header>
    {feedback === 'forbidden' ? <PurchaseMessage title="Akses ditolak" text="Akun Anda belum memiliki izin untuk membuka halaman ini." /> : <>
      <form className="purchase-panel purchase-filters" method="get" action={path} key={toURL(query, path, 1)}>
        <div className="purchase-filter-fields">
          <label>Kata kunci<input type="search" name="q" defaultValue={query.q} placeholder="Nomor, referensi, atau supplier" maxLength={100} /></label>
          <label>Dari tanggal<input type="date" name="from" defaultValue={query.from} min="1000-01-01" required /></label>
          <label>Sampai tanggal<input type="date" name="to" defaultValue={query.to} min="1000-01-01" required /></label>
          <label>Status<select name="status" defaultValue={query.status}><option value="">Semua status</option>
            {PURCHASE_HISTORY_STATUSES.map((status) => <option key={status} value={status}>{statusNames[status]}</option>)}
          </select></label>
        </div>
        <details className="purchase-filter-more" open={advanced || undefined}>
          <summary><SlidersHorizontal size={16} aria-hidden="true" /> Filter lainnya</summary>
          <div className="purchase-filter-fields purchase-filter-extra">
            <label>ID supplier<input type="number" name="supplierId" min="1" max="2147483647" step="1" defaultValue={query.supplierId ?? ''} /></label>
            <label>Jenis<select name="kind" defaultValue={query.kind}><option value="">Semua jenis</option><option>Reguler</option><option>Konsinyasi</option></select></label>
            <label>Termin<select name="terms" defaultValue={query.terms}><option value="">Semua termin</option><option value="Cash">Tunai</option><option>Kredit</option></select></label>
            <label>Status pembayaran<input name="paymentStatus" maxLength={50} defaultValue={query.paymentStatus} /></label>
            <label>Urutkan<select name="sort" defaultValue={query.sort}><option value="newest">Terbaru</option><option value="oldest">Terlama</option>
              <option value="code">Nomor dokumen</option><option value="supplier">Nama supplier</option>{viewPrices && <option value="total">Nilai tertinggi</option>}
            </select></label>
          </div>
        </details>
        <div className="purchase-actions">
          <button className="purchase-button purchase-button-primary" type="submit"><Search size={16} aria-hidden="true" />Terapkan filter</button>
          <Link className="purchase-button" href={path} prefetch={false}>Reset filter</Link>
        </div>
      </form>
      {feedback === 'invalid' && <PurchaseMessage title="Filter pembelian tidak valid" text="Periksa tanggal dan nilai filter, lalu terapkan kembali." />}
      {feedback === 'unavailable' && <PurchaseMessage title="Pembelian belum dapat dimuat" text="Data pembelian belum tersedia. Coba lagi dalam beberapa saat." href={toURL(query, path, query.page)} />}
      {result && <section className="purchase-panel purchase-results" aria-label={report ? 'Hasil laporan pembelian' : 'Daftar dokumen pembelian'}>
        <dl className="purchase-metrics">
          <div><dt>Dokumen</dt><dd>{purchaseNumber(result.pagination.total)}</dd></div>
          {result.pricesVisible && <>
            <div><dt>Nilai dokumen diterima</dt><dd>{purchaseMoney(result.summary.receivedTotalSen)}</dd></div>
            <div><dt>Sisa bayar reguler diterima</dt><dd>{purchaseMoney(result.summary.outstandingTotalSen)}</dd></div>
          </>}
        </dl>
        {result.pricesVisible && (result.summary.receivedTotalSen === null || result.summary.outstandingTotalSen === null) &&
          <p className="purchase-summary-note">Ringkasan nominal tidak lengkap untuk filter ini. Periksa nilai yang tercatat pada dokumen.</p>}
        {result.items.length > 0 ? <>
          <p className="purchase-scroll-hint">Geser tabel untuk melihat kolom lainnya.</p>
          <div className="purchase-table-scroll" role="region" aria-label="Tabel dokumen pembelian" tabIndex={0}>
          <table className="purchase-table">
            <thead><tr><th scope="col">Nomor</th><th scope="col">Tanggal</th><th scope="col">Supplier</th><th scope="col">Jenis</th>
              <th scope="col">Status</th><th scope="col" className="purchase-numeric">Produk / Qty</th>
              {result.pricesVisible && <th scope="col" className="purchase-numeric">Total tersimpan</th>}<th scope="col">Pembayaran</th></tr></thead>
            <tbody>{result.items.map((row) => <tr key={row.id}>
              <th scope="row">{viewDetail ? <Link className="purchase-document" href={`/purchase/${row.id}`} prefetch={false}>{row.code || `#${row.id}`}</Link> : row.code || `#${row.id}`}
                {row.reference && <small>{row.reference}</small>}</th>
              <td>{purchaseDate(row.date)}</td>
              <td>{row.supplierName ?? `Supplier #${row.supplierId} tidak tersedia`}</td>
              <td>{row.kind || '—'}</td>
              <td><PurchaseStatus status={row.status} recordStatus={row.recordStatus} /></td>
              <td className="purchase-numeric">{purchaseNumber(row.productCount)} / {purchaseNumber(row.baseQuantity)}</td>
              {result.pricesVisible && <td className="purchase-numeric">{purchaseMoney(row.grandTotalSen)}</td>}
              <td>{row.paymentStatus || '—'}</td>
            </tr>)}</tbody>
          </table>
          </div>
        </> : <div className="purchase-empty"><h2>{result.pagination.total > 0 ? 'Halaman ini tidak berisi dokumen' : 'Belum ada pembelian untuk filter ini'}</h2>
          <p>{result.pagination.total > 0 ? 'Pilih halaman sebelumnya atau mulai dari halaman pertama.' : 'Coba ubah kata kunci, status, atau rentang tanggal.'}</p></div>}
        <PurchasePaginationBar pagination={result.pagination} label="Halaman daftar pembelian" href={(page) => toURL(query, path, page)} />
      </section>}
    </>}
  </div>;
}
