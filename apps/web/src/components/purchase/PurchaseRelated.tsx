import Link from 'next/link';
import { notFound } from 'next/navigation';
import { parsePurchaseId, parsePurchasePagination, PurchaseHistoryError } from '@koperasi/domain/purchase/history';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import type { PageAuth } from '@/infrastructure/auth/page-guard';
import { purchaseSearchParams } from '@/infrastructure/purchase/page-search';
import { PrismaPurchaseReadRepository } from '@/infrastructure/repositories/prisma-purchase-read.repository';
import { PurchaseMessage, PurchasePaginationBar, purchaseDate, purchaseMoney, purchaseNumber } from './PurchaseDisplay';

type Search = Record<string, string | string[] | undefined>;

export async function PurchaseRelated({ auth, params, searchParams, type }: {
  auth: PageAuth;
  params: Promise<{ id: string; returnId?: string }>;
  searchParams: Promise<Search>;
  type: 'payments' | 'returns' | 'return';
}) {
  if (auth.kind === 'unavailable') return <PurchaseMessage title="Layanan tidak tersedia" href="/purchase" linkText="Kembali ke Pembelian" />;
  if (auth.kind !== 'ok') return <PurchaseMessage title="Akses ditolak" />;
  const { ctx, services } = auth;
  const { id, returnId } = await params;
  let purchaseId: number;
  let scopedReturnId: number | undefined;
  try {
    purchaseId = parsePurchaseId(id);
    scopedReturnId = returnId === undefined ? undefined : parsePurchaseId(returnId);
  } catch { notFound(); }
  const path = `/purchase/${purchaseId}`;
  const payments = type === 'payments';
  const title = payments ? 'Riwayat pembayaran' : scopedReturnId === undefined ? 'Riwayat retur' : 'Rincian retur';
  const relatedPath = payments ? `${path}/payments` : scopedReturnId === undefined ? `${path}/returns` : `${path}/returns/${scopedReturnId}`;

  let data;
  try {
    if (!await ctx.hasPermission(payments ? 'purchase_payment_view' : 'purchase_return_view')) data = 'forbidden' as const;
    else {
      const page = parsePurchasePagination(purchaseSearchParams(await searchParams), scopedReturnId === undefined ? 25 : 50);
      const repository = new PrismaPurchaseReadRepository();
      const parent = await repository.purchaseReference(ctx.companyId, purchaseId);
      if (parent === null) data = null;
      else if (payments) data = { parent, payments: await repository.payments(ctx.companyId, purchaseId, page) };
      else if (scopedReturnId === undefined) data = { parent, returns: await repository.returns(ctx.companyId, purchaseId, page) };
      else data = { parent, detail: await repository.findReturn(ctx.companyId, purchaseId, scopedReturnId, page) };
    }
  } catch (error) {
    if (error instanceof PurchaseHistoryError) return <PurchaseMessage title="Halaman rincian tidak valid" href={relatedPath} linkText="Halaman pertama" />;
    services.deps.log('purchase_related_page_unavailable');
    return <PurchaseMessage title="Riwayat belum dapat dimuat" href={relatedPath} />;
  }
  if (data === 'forbidden') return <PurchaseMessage title="Akses ditolak" href={path} linkText="Kembali ke dokumen" />;
  const pagination = data?.payments?.pagination ?? data?.returns?.pagination ?? data?.detail?.lines.pagination;
  if (!data || !pagination) notFound();
  const document = data.detail?.document;
  return <div className="purchase-page">
    <PageBreadcrumbs tail={[{ label: data.parent || `#${purchaseId}`, href: path, icon: 'detail' }, { label: title, icon: 'detail' }]} />
    <header className="purchase-heading">
      <div><h1>{document ? document.code || title : title}</h1><p>Pembelian {data.parent || `#${purchaseId}`}</p></div>
      <Link href={scopedReturnId === undefined ? path : `${path}/returns`} className="purchase-button">Kembali</Link>
    </header>
    <section className="purchase-panel purchase-section">
      <h2>{title}</h2>
      {document && <dl className="purchase-detail-grid">
        <div><dt>Tanggal</dt><dd>{purchaseDate(document.date)}</dd></div>
        <div><dt>Status</dt><dd>{document.status || '—'}</dd></div>
        <div><dt>Total tersimpan</dt><dd>{purchaseMoney(document.totalSen)}</dd></div>
      </dl>}
      {!pagination.total ? <p className="purchase-empty-text">Belum ada catatan untuk dokumen ini.</p> : <>
        <div className="purchase-table-scroll" role="region" aria-label={title} tabIndex={0}>
          <table className="purchase-table">
            {data.payments && <><thead><tr><th scope="col">Tanggal</th><th scope="col">Metode</th><th scope="col">Status</th>
              <th scope="col" className="purchase-numeric">Nilai tersimpan</th></tr></thead>
              <tbody>{data.payments.items.map((item) => <tr key={item.id}><td>{purchaseDate(item.date)}</td><td>{item.method || '—'}</td>
                <td>{item.recordStatus === 1 ? 'Aktif' : 'Nonaktif'}</td><td className="purchase-numeric">{purchaseMoney(item.amountSen)}</td></tr>)}</tbody></>}
            {data.returns && <><thead><tr><th scope="col">Nomor retur</th><th scope="col">Tanggal</th><th scope="col">Status</th>
              <th scope="col" className="purchase-numeric">Nilai tersimpan</th></tr></thead>
              <tbody>{data.returns.items.map((item) => <tr key={item.id}>
                <th scope="row"><Link className="purchase-document" href={`${path}/returns/${item.id}`}>{item.code || `#${item.id}`}</Link></th>
                <td>{purchaseDate(item.date)}</td><td>{item.status || '—'}</td><td className="purchase-numeric">{purchaseMoney(item.totalSen)}</td></tr>)}</tbody></>}
            {data.detail && <><thead><tr><th scope="col">Produk</th><th scope="col" className="purchase-numeric">Qty dasar</th>
              <th scope="col" className="purchase-numeric">Harga / Unit</th><th scope="col" className="purchase-numeric">Nilai tersimpan</th></tr></thead>
              <tbody>{data.detail.lines.items.map((item) => <tr key={item.id}>
                <th scope="row">{item.productName ?? `Produk #${item.productId} tidak tersedia`}</th>
                <td className="purchase-numeric">{purchaseNumber(item.quantity)}</td><td className="purchase-numeric">{purchaseMoney(item.unitPriceSen)}</td>
                <td className="purchase-numeric">{purchaseMoney(item.totalSen)}</td></tr>)}</tbody></>}
          </table>
        </div>
        <PurchasePaginationBar pagination={pagination} label={`Halaman ${title.toLowerCase()}`}
          href={(page) => `${relatedPath}?page=${page}&pageSize=${pagination.pageSize}`} />
      </>}
    </section>
  </div>;
}
