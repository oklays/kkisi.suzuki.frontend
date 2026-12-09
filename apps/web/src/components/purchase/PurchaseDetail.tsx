import Link from 'next/link';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import type { PurchaseDetail as Detail } from '@koperasi/application/purchase/history';
import {
  PurchasePaginationBar, PurchaseStatus, PurchaseWarnings, purchaseDate, purchaseMoney, purchaseNumber, purchaseTime,
} from './PurchaseDisplay';

const postingLabels: Record<Detail['posting'], string> = {
  'posted': 'Stok diposting',
  'not-posted': 'Stok belum diposting',
  'reversed': 'Posting dibalik',
  'legacy-received': 'Diterima di sistem lama',
  'unknown': 'Status posting tidak tersedia',
};
const eventLabels: Record<string, string> = {
  create: 'Pembuatan dokumen', receive: 'Penerimaan', edit: 'Perubahan', correct: 'Koreksi',
  cancel: 'Pembatalan', payment: 'Pembayaran', return: 'Retur',
};

export function PurchaseDetail({ detail, branchName, canViewPayments, canViewReturns, actions }: {
  detail: Detail; branchName: string; canViewPayments: boolean; canViewReturns: boolean; actions?: React.ReactNode;
}) {
  const { purchase, lines, linePagination, posting, version, warnings, events, eventsTruncated } = detail;
  const path = `/purchase/${purchase.id}`;
  const code = purchase.code || `#${purchase.id}`;
  return <div className="purchase-page">
    <PageBreadcrumbs tail={[{ label: code, icon: 'detail' }]} />
    <header className="purchase-heading">
      <div><h1>{code}</h1><p>{purchaseDate(purchase.date)} · {branchName}</p></div>
      <div className="purchase-actions">
        <PurchaseStatus status={purchase.status} recordStatus={purchase.recordStatus} />
        <details className="purchase-print">
          <summary className="purchase-button">Cetak dokumen</summary>
          <div className="purchase-actions">
            <a className="purchase-button" href={`/api/purchase/${purchase.id}/documents?variant=invoice`}>Faktur Pembelian</a>
            {purchase.status === 'Received' && <>
              <a className="purchase-button" href={`/api/purchase/${purchase.id}/documents?variant=rr`}>Laporan Penerimaan</a>
              <a className="purchase-button" href={`/api/purchase/${purchase.id}/documents?variant=surat-jalan`}>Surat Jalan</a>
            </>}
          </div>
        </details>
      </div>
    </header>
    <PurchaseWarnings items={warnings} />
    {actions}
    <section className="purchase-panel purchase-section" aria-labelledby="purchase-identity">
      <h2 id="purchase-identity">Informasi pembelian</h2>
      <dl className="purchase-detail-grid">
        <div><dt>Supplier</dt><dd>{purchase.supplierName ?? `Supplier #${purchase.supplierId} tidak tersedia`}</dd></div>
        <div><dt>Referensi supplier</dt><dd>{purchase.reference || '—'}</dd></div>
        <div><dt>Jenis pembelian</dt><dd>{purchase.kind || '—'}</dd></div>
        <div><dt>Termin</dt><dd>{purchase.terms === 'Cash' ? 'Tunai' : purchase.terms || '—'}</dd></div>
        <div><dt>Jatuh tempo</dt><dd>{purchaseDate(purchase.dueDate)}</dd></div>
        <div><dt>Faktur pajak</dt><dd>{purchase.supplierTaxInvoice ? 'Ya' : 'Tidak'}</dd></div>
        <div><dt>Posting stok</dt><dd>{postingLabels[posting]}</dd></div>
        {version !== null && <div><dt>Versi dokumen</dt><dd>{purchaseNumber(version)}</dd></div>}
        {purchase.note && <div className="purchase-note"><dt>Catatan pembelian</dt><dd>{purchase.note}</dd></div>}
      </dl>
    </section>
    <section className="purchase-panel purchase-section purchase-detail-lines" aria-labelledby="purchase-lines">
      <div className="purchase-section-header">
        <h2 id="purchase-lines">Rincian produk</h2>
        <p>{purchaseNumber(purchase.productCount)} produk · {purchaseNumber(purchase.baseQuantity)} unit dasar</p>
      </div>
      {lines.length ? <>
        <p className="purchase-scroll-hint">Geser tabel untuk melihat kolom lainnya.</p>
        <div className="purchase-table-scroll" role="region" aria-label="Tabel rincian produk" tabIndex={0}>
        <table className="purchase-table">
          <thead><tr><th scope="col">Produk</th><th scope="col" className="purchase-numeric">Qty dasar</th>
            <th scope="col" className="purchase-numeric">Unit / Pak</th><th scope="col" className="purchase-numeric">Harga / Unit</th>
            <th scope="col" className="purchase-numeric">Diskon</th><th scope="col" className="purchase-numeric">Pajak</th>
            <th scope="col">Kedaluwarsa</th><th scope="col">Status</th><th scope="col" className="purchase-numeric">Nilai tersimpan</th></tr></thead>
          <tbody>{lines.map((line) => <tr key={line.id}>
            <th scope="row">{line.productName ?? `Produk #${line.productId} tidak tersedia`}
              {line.currentCode && <small>Kode saat ini {line.currentCode}</small>}</th>
            <td className="purchase-numeric">{purchaseNumber(line.quantity)}</td><td className="purchase-numeric">{purchaseNumber(line.unitsPerPack)}</td>
            <td className="purchase-numeric">{purchaseMoney(line.unitPriceSen)}</td><td className="purchase-numeric">{purchaseMoney(line.discountSen)}</td>
            <td className="purchase-numeric">{purchaseMoney(line.taxSen)}</td><td>{purchaseDate(line.expiryDate)}</td>
            <td><PurchaseStatus status={line.status} recordStatus={line.recordStatus} /></td>
            <td className="purchase-numeric">{purchaseMoney(line.totalSen)}</td>
          </tr>)}</tbody>
        </table>
        </div>
      </> : <p className="purchase-empty-text">Tidak ada rincian produk pada halaman ini.</p>}
      <PurchasePaginationBar pagination={linePagination} label="Halaman rincian produk"
        href={(page) => `${path}?page=${page}&pageSize=${linePagination.pageSize}`} />
    </section>
    <div className="purchase-detail-columns">
      <section className="purchase-panel purchase-section" aria-labelledby="purchase-totals">
        <h2 id="purchase-totals">Nilai tersimpan</h2>
        <dl className="purchase-breakdown">
          <div><dt>Subtotal</dt><dd>{purchaseMoney(purchase.subtotalSen)}</dd></div>
          <div><dt>Diskon dokumen</dt><dd>{purchaseMoney(purchase.discountSen)}</dd></div>
          <div><dt>Biaya lain</dt><dd>{purchaseMoney(purchase.chargesSen)}</dd></div>
          <div><dt>Pembulatan tercatat</dt><dd>{purchaseMoney(purchase.roundOffLegacySen)}</dd></div>
          <div><dt>Total</dt><dd>{purchaseMoney(purchase.grandTotalSen)}</dd></div>
        </dl>
      </section>
      <section className="purchase-panel purchase-section" aria-labelledby="purchase-settlement">
        <h2 id="purchase-settlement">Pembayaran &amp; retur</h2>
        <dl className="purchase-breakdown">
          <div><dt>Status pembayaran</dt><dd>{purchase.paymentStatus || '—'}</dd></div>
          <div><dt>Jumlah terbayar tersimpan</dt><dd>{purchaseMoney(purchase.paidSen)}</dd></div>
        </dl>
        {purchase.kind === 'Konsinyasi' && <p className="purchase-empty-text">Dokumen ini menggunakan penyelesaian konsinyasi.</p>}
        {(canViewPayments || canViewReturns) && <div className="purchase-related-actions">
          {canViewPayments && <Link className="purchase-button" href={`${path}/payments`} prefetch={false}>Riwayat pembayaran</Link>}
          {canViewReturns && <Link className="purchase-button" href={`${path}/returns`} prefetch={false}>Riwayat retur</Link>}
        </div>}
      </section>
    </div>
    {events.length > 0 && <section className="purchase-panel purchase-section" aria-labelledby="purchase-events">
      <h2 id="purchase-events">Riwayat posting dan koreksi</h2>
      {eventsTruncated && <p className="purchase-empty-text">Menampilkan 50 kejadian terbaru.</p>}
      <ol className="purchase-events">
        {events.map((event) => <li key={event.id}>
          <div><strong>{eventLabels[event.operation] ?? event.operation}</strong><span>Versi {event.version} · Operator #{event.actorId}</span></div>
          <time dateTime={event.at}>{purchaseTime(event.at)} WIB</time>
          {event.reason && <p>{event.reason}</p>}
          <small>{event.sourceTable} #{event.sourceId}{event.reversalOf !== null && ` · Pembalikan kejadian #${event.reversalOf}`}</small>
        </li>)}
      </ol>
    </section>}
  </div>;
}
