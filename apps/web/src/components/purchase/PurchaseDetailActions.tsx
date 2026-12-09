import type { AuthContext } from '@koperasi/application/auth/validate-session';
import type { PurchaseDetail } from '@koperasi/application/purchase/history';
import { businessDates } from '@koperasi/domain/pos/sale';
import { purchaseStagingWritesAvailable } from '@/infrastructure/purchase/command-availability';
import { purchasePaymentMethods, purchaseReversalChoices } from '@/infrastructure/purchase/detail-action-data';
import { eligiblePurchaseDetailActions } from './detail-action-model';
import { PurchaseDetailActionPanel } from './PurchaseDetailActionPanel';

export async function PurchaseDetailActions({ detail, ctx, csrfToken }: {
  detail: PurchaseDetail;
  ctx: AuthContext;
  csrfToken: string;
}) {
  if (!purchaseStagingWritesAvailable() || detail.version === null || !csrfToken) return null;
  const [edit, pay, returnPermission, cancel] = await Promise.all([
    ctx.hasPermission('purchase_edit'),
    ctx.hasPermission('purchase_payment_add'),
    ctx.hasPermission('purchase_return_add'),
    ctx.hasPermission('purchase_delete'),
  ]).catch(() => [false, false, false, false]);
  const today = businessDates(new Date()).day;
  const available = eligiblePurchaseDetailActions(detail, { edit, pay, return: returnPermission, cancel }, today);
  const { purchase } = detail;
  if (!available || !purchase.date || purchase.grandTotalSen === null || purchase.paidSen === null) return null;

  const received = detail.posting === 'posted';
  const hasReturns = detail.warnings.includes('LEGACY_RETURN_TOTAL');
  const needsReversalData = received && (available.return || available.cancel || (available.pay && hasReturns));
  const [methods, reversals] = await Promise.all([
    available.pay ? purchasePaymentMethods().catch(() => []) : [],
    needsReversalData ? purchaseReversalChoices(ctx.companyId, purchase.id, detail.version, purchase.grandTotalSen).catch(() => null) : null,
  ]);
  const payMethods = hasReturns && !reversals ? [] : methods;
  const returnLines = available.return ? reversals?.lines ?? [] : [];
  const canCancel = available.cancel && (!received || reversals?.canCancel === true);
  if (!available.edit && !payMethods.length && !returnLines.some((line) => line.remaining > 0) && !canCancel) return null;

  return <PurchaseDetailActionPanel
    key={`${ctx.companyId}:${purchase.id}`}
    csrfToken={csrfToken}
    purchaseId={purchase.id}
    version={detail.version}
    today={today}
    purchaseDate={purchase.date}
    status={purchase.status}
    canEdit={available.edit}
    canCancel={canCancel}
    methods={payMethods}
    returnLines={returnLines}
    totalSen={purchase.grandTotalSen}
    paidSen={purchase.paidSen}
    baseQuantity={purchase.baseQuantity}
  />;
}
