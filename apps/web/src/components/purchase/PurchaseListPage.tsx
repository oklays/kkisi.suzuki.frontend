import { PurchaseHistoryError, parsePurchaseQuery } from '@koperasi/domain/purchase/history';
import type { PurchasePage } from '@koperasi/application/purchase/history';
import type { ConsoleAuth } from '@/infrastructure/auth/page-guard';
import { purchaseStagingWritesAvailable } from '@/infrastructure/purchase/command-availability';
import { purchaseSearchParams } from '@/infrastructure/purchase/page-search';
import { PrismaPurchaseReadRepository } from '@/infrastructure/repositories/prisma-purchase-read.repository';
import { PurchaseMessage } from './PurchaseDisplay';
import { PurchaseScreen } from './PurchaseScreen';

type Search = Record<string, string | string[] | undefined>;

export async function PurchaseListPage({ auth, searchParams, report = false }: { auth: ConsoleAuth; searchParams: Promise<Search>; report?: boolean }) {
  const path = report ? '/purchase/report' : '/purchase';
  if (auth.kind !== 'ok') return <PurchaseMessage title="Layanan tidak tersedia" href={path} />;
  const { ctx, services, capabilities } = auth;
  const viewDetail = capabilities.has('toko.purchase.view');
  const canReport = capabilities.has('toko.purchase.report');
  const currentDate = services.deps.clock.now();
  const defaults = parsePurchaseQuery(new URLSearchParams(), currentDate);
  if (report ? !canReport : !viewDetail) {
    return <PurchaseScreen query={defaults} report={report} viewPrices={false} viewDetail={false} canReport={false} canCreate={false} feedback="forbidden" />;
  }

  let canCreate = false;
  let query = defaults;
  let feedback: 'invalid' | 'unavailable' | undefined;
  let result: PurchasePage | undefined;
  try {
    canCreate = !report && purchaseStagingWritesAvailable() && await ctx.hasPermission('purchase_add');
    query = parsePurchaseQuery(purchaseSearchParams(await searchParams), currentDate);
    if (!viewDetail && query.sort === 'total') throw new PurchaseHistoryError();
    result = await new PrismaPurchaseReadRepository().list({ companyId: ctx.companyId, viewPrices: viewDetail }, query);
  } catch (error) {
    feedback = error instanceof PurchaseHistoryError ? 'invalid' : 'unavailable';
    if (error instanceof PurchaseHistoryError) query = defaults;
    else services.deps.log('purchase_read_page_unavailable');
  }
  return <PurchaseScreen query={query} result={result} feedback={feedback} report={report} viewDetail={viewDetail} viewPrices={viewDetail}
    canReport={canReport} canCreate={canCreate} />;
}
