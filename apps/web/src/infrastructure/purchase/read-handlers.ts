import { AuthError } from '@koperasi/domain/auth/errors';
import { PurchaseHistoryError, parsePurchaseId, parsePurchaseLookup, parsePurchasePagination, parsePurchaseQuery } from '@koperasi/domain/purchase/history';
import type { PurchaseReadRepository } from '@koperasi/application/purchase/history';
import type { AuthContext } from '@koperasi/application/auth/validate-session';
import { errorResponse, guard, json, type AuthServices } from '../auth/http.ts';
import { PrismaPurchaseReadRepository } from '../repositories/prisma-purchase-read.repository.ts';
import { purchaseModuleEnabled } from '../../features/purchase/flags.ts';

type Factory = () => PurchaseReadRepository;
const repository = () => new PrismaPurchaseReadRepository();

function search(request: Request): URLSearchParams {
  return new URL(request.url).searchParams;
}

async function read<T>(services: AuthServices, request: Request, permission: string,
  run: (ctx: AuthContext) => Promise<T | null>): Promise<Response> {
  if (!purchaseModuleEnabled()) return json(404, { error: 'NOT_FOUND' });
  const access = await guard(services, request, { permission });
  if (!access.ok) return access.response;
  try {
    const result = await run(access.ctx);
    return result === null ? json(404, { error: 'NOT_FOUND' }) : json(200, result);
  } catch (error) {
    if (error instanceof PurchaseHistoryError) return json(400, { error: error.code });
    if (error instanceof AuthError) return errorResponse(services, error);
    services.deps.log('purchase_read_unavailable');
    return json(503, { error: 'PURCHASE_UNAVAILABLE' }, { 'Retry-After': '5' });
  }
}

export function handlePurchaseList(services: AuthServices, request: Request, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    const query = parsePurchaseQuery(search(request), services.deps.clock.now());
    return getRepository().list({ companyId: ctx.companyId, viewPrices: true }, query);
  });
}

export function handlePurchaseReport(services: AuthServices, request: Request, getRepository: Factory = repository) {
  return read(services, request, 'purchase_report', async (ctx) => {
    const query = parsePurchaseQuery(search(request), services.deps.clock.now());
    const viewPrices = await ctx.hasPermission('purchase_view');
    if (!viewPrices && query.sort === 'total') throw new AuthError('FORBIDDEN');
    return getRepository().list({ companyId: ctx.companyId, viewPrices }, query);
  });
}

export function handlePurchaseDetail(services: AuthServices, request: Request, id: string, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    const purchaseId = parsePurchaseId(id);
    const page = parsePurchasePagination(search(request));
    return getRepository().find(ctx.companyId, purchaseId, page);
  });
}

export function handlePurchaseLookups(services: AuthServices, request: Request, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    if (!await ctx.hasPermission('purchase_add') && !await ctx.hasPermission('purchase_edit')) throw new AuthError('FORBIDDEN');
    const query = parsePurchaseLookup(search(request));
    return getRepository().lookups(ctx.companyId, query);
  });
}

export function handlePurchasePayments(services: AuthServices, request: Request, id: string, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    if (!await ctx.hasPermission('purchase_payment_view')) throw new AuthError('FORBIDDEN');
    const purchaseId = parsePurchaseId(id);
    const page = parsePurchasePagination(search(request), 25);
    return getRepository().payments(ctx.companyId, purchaseId, page);
  });
}

export function handlePurchaseReturns(services: AuthServices, request: Request, id: string, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    if (!await ctx.hasPermission('purchase_return_view')) throw new AuthError('FORBIDDEN');
    const purchaseId = parsePurchaseId(id);
    const page = parsePurchasePagination(search(request), 25);
    return getRepository().returns(ctx.companyId, purchaseId, page);
  });
}

export function handlePurchaseReturnDetail(services: AuthServices, request: Request, id: string, returnId: string, getRepository: Factory = repository) {
  return read(services, request, 'purchase_view', async (ctx) => {
    if (!await ctx.hasPermission('purchase_return_view')) throw new AuthError('FORBIDDEN');
    const purchaseId = parsePurchaseId(id);
    const scopedReturnId = parsePurchaseId(returnId);
    const page = parsePurchasePagination(search(request));
    return getRepository().findReturn(ctx.companyId, purchaseId, scopedReturnId, page);
  });
}
