import { notFound } from 'next/navigation';
import { PurchaseHistoryError, parsePurchaseId, parsePurchasePagination } from '@koperasi/domain/purchase/history';
import { PurchaseDetailActions } from '@/components/purchase/PurchaseDetailActions';
import { PurchaseDetail } from '@/components/purchase/PurchaseDetail';
import { PurchaseMessage } from '@/components/purchase/PurchaseDisplay';
import { requirePagePermission } from '@/infrastructure/auth/page-guard';
import { purchaseSearchParams } from '@/infrastructure/purchase/page-search';
import { PrismaPurchaseReadRepository } from '@/infrastructure/repositories/prisma-purchase-read.repository';

export default async function PurchaseDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePagePermission('purchase_view');
  if (auth.kind === 'forbidden') return <PurchaseMessage title="Akses ditolak" text="Akun Anda belum memiliki izin melihat pembelian." />;
  if (auth.kind !== 'ok') return <PurchaseMessage title="Layanan tidak tersedia" href="/purchase" linkText="Kembali ke Pembelian" />;
  const { ctx, services } = auth;
  const { id } = await params;
  let purchaseId: number;
  try { purchaseId = parsePurchaseId(id); }
  catch { notFound(); }

  let result;
  try {
    const page = parsePurchasePagination(purchaseSearchParams(await searchParams));
    result = await Promise.all([
      new PrismaPurchaseReadRepository().find(ctx.companyId, purchaseId, page),
      services.deps.companies.findActive(ctx.companyId),
      ctx.hasPermission('purchase_payment_view'),
      ctx.hasPermission('purchase_return_view'),
    ]);
  } catch (error) {
    if (error instanceof PurchaseHistoryError) return <PurchaseMessage title="Halaman rincian tidak valid" href={`/purchase/${purchaseId}`} linkText="Kembali ke rincian" />;
    services.deps.log('purchase_detail_page_unavailable');
    return <PurchaseMessage title="Rincian pembelian belum dapat dimuat" href={`/purchase/${purchaseId}`} />;
  }
  const [detail, company, canViewPayments, canViewReturns] = result;
  if (!detail) notFound();
  return <PurchaseDetail detail={detail} branchName={company?.name ?? 'Cabang aktif'} canViewPayments={canViewPayments} canViewReturns={canViewReturns}
    actions={<PurchaseDetailActions detail={detail} ctx={ctx} csrfToken={services.keys.csrfToken(ctx.sidHash)} />} />;
}
