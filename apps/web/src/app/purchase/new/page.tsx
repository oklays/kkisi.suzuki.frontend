import { notFound } from 'next/navigation';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import { PurchaseMessage } from '@/components/purchase/PurchaseDisplay';
import { PurchaseForm } from '@/components/purchase/PurchaseForm';
import { requirePagePermission } from '@/infrastructure/auth/page-guard';
import { purchaseStagingWritesAvailable } from '@/infrastructure/purchase/command-availability';
import { purchaseFinancialPolicyName } from '@/features/purchase/financial-policy';
import { purchaseToday } from '@koperasi/domain/purchase/history';

export const metadata = { title: 'Buat Pembelian · Koperasi Suzuki Mart' };

export default async function NewPurchasePage() {
  const auth = await requirePagePermission('purchase_view');
  if (auth.kind === 'forbidden') return <PurchaseMessage title="Akses ditolak" />;
  if (auth.kind !== 'ok') return <PurchaseMessage title="Layanan tidak tersedia" />;
  if (!purchaseStagingWritesAvailable()) notFound();
  const { ctx, services } = auth;
  let access;
  try {
    access = await Promise.all([
      ctx.hasPermission('purchase_add'), ctx.hasPermission('purchase_edit'), services.deps.companies.findActive(ctx.companyId),
    ]);
  } catch {
    services.deps.log('purchase_create_page_unavailable');
    return <PurchaseMessage title="Form pembelian belum dapat dimuat" href="/purchase/new" />;
  }
  const [canCreate, canReceive, company] = access;
  if (!canCreate) return <PurchaseMessage title="Akses ditolak" text="Akun Anda belum memiliki izin membuat pembelian." />;
  return <div className="purchase-page">
    <PageBreadcrumbs />
    <header className="purchase-heading"><div><h1>Buat Pembelian</h1><p>{company?.name ?? 'Cabang aktif'}</p></div></header>
    <PurchaseForm csrfToken={services.keys.csrfToken(ctx.sidHash)} sessionScope={`${ctx.userId}:${ctx.companyId}`}
      currentDate={purchaseToday(services.deps.clock.now())} canReceive={canReceive}
      financialPolicy={purchaseFinancialPolicyName()} />
  </div>;
}
