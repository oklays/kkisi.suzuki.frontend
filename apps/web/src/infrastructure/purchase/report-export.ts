import { AuthError } from '@koperasi/domain/auth/errors';
import { PurchaseHistoryError, parsePurchaseQuery, type PurchaseQuery } from '@koperasi/domain/purchase/history';
import type { PurchaseHistoryItem, PurchaseReadScope } from '@koperasi/application/purchase/history';
import { PURCHASE_EXPORT_MAX_ROWS, purchaseReportWorkbook } from '@koperasi/application/purchase/report-export';
import { errorResponse, guard, json, type AuthServices } from '../auth/http.ts';
import { prisma } from '../db/prisma.ts';
import { PrismaPurchaseReadRepository } from '../repositories/prisma-purchase-read.repository.ts';
import { purchaseModuleEnabled } from '../../features/purchase/flags.ts';

const PAGE = 100;

/** Loads every filtered row in one snapshot, so the file never mixes two states of the same range; null when over the cap. */
export type PurchaseExportLoader = (scope: PurchaseReadScope, query: PurchaseQuery) => Promise<PurchaseHistoryItem[] | null>;
export const loadPurchaseExportRows: PurchaseExportLoader = (scope, query) => prisma.$transaction(async (tx) => {
  const repository = new PrismaPurchaseReadRepository(tx);
  const first = await repository.list(scope, query);
  if (first.pagination.total > PURCHASE_EXPORT_MAX_ROWS) return null;
  const items: PurchaseHistoryItem[] = [...first.items];
  for (let page = 2; items.length < first.pagination.total; page++) {
    const next = await repository.list(scope, { ...query, page });
    if (!next.items.length) break;
    items.push(...next.items);
  }
  return items;
}, { isolationLevel: 'RepeatableRead', timeout: 15000 });

/** D-07: the purchase report as .xlsx, with the report's own filters, permission and price visibility. */
export async function handlePurchaseReportExport(services: AuthServices, request: Request, load: PurchaseExportLoader = loadPurchaseExportRows) {
  if (!purchaseModuleEnabled()) return json(404, { error: 'NOT_FOUND' });
  const access = await guard(services, request, { permission: 'purchase_report' });
  if (!access.ok) return access.response;
  const { companyId } = access.ctx;
  try {
    const params = new URL(request.url).searchParams;
    if (params.has('page') || params.has('pageSize')) throw new PurchaseHistoryError();
    const query = { ...parsePurchaseQuery(params, services.deps.clock.now()), page: 1, pageSize: PAGE };
    const pricesVisible = await access.ctx.hasPermission('purchase_view');
    if (!pricesVisible && query.sort === 'total') throw new AuthError('FORBIDDEN');
    const scope = { companyId, viewPrices: pricesVisible };
    const [rows, branch] = await Promise.all([load(scope, query), services.deps.companies.findActive(companyId)]);
    if (!branch) return json(404, { error: 'NOT_FOUND' });
    if (!rows) return json(422, { error: 'EXPORT_TOO_LARGE', maxRows: PURCHASE_EXPORT_MAX_ROWS });
    const body = purchaseReportWorkbook(rows, { pricesVisible, storeName: branch.name });
    return new Response(Buffer.from(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="pembelian-${query.from}-${query.to}.xlsx"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof PurchaseHistoryError) return json(400, { error: error.code });
    if (error instanceof AuthError) return errorResponse(services, error);
    services.deps.log('purchase_export_unavailable');
    return json(503, { error: 'PURCHASE_UNAVAILABLE' }, { 'Retry-After': '5' });
  }
}
