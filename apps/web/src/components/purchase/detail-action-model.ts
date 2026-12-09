import type { PurchaseDetail } from '@koperasi/application/purchase/history';
import type { PurchaseCommandResult } from '@koperasi/domain/purchase';

export type PurchaseDetailGrants = { edit: boolean; pay: boolean; return: boolean; cancel: boolean };
export type PurchaseReturnOption = {
  id: number;
  name: string;
  code: string | null;
  purchased: number;
  returned: number;
  remaining: number;
  unitPriceSen: number;
};

export function eligiblePurchaseDetailActions(
  { purchase, version, posting, warnings }: Pick<PurchaseDetail, 'purchase' | 'version' | 'posting' | 'warnings'>,
  grants: PurchaseDetailGrants,
  today: string,
): PurchaseDetailGrants | null {
  const posted = purchase.status === 'Received' && posting === 'posted';
  const unposted = (purchase.status === 'Pending' || purchase.status === 'Ordered') && posting === 'not-posted';
  const { grandTotalSen, paidSen } = purchase;
  if (!Number.isSafeInteger(version) || version === null || version <= 0 || purchase.kind !== 'Reguler' ||
    purchase.recordStatus !== 1 || !purchase.date || purchase.date < '2025-01-01' || purchase.date > today ||
    purchase.lineCount < 1 || purchase.lineCount > 200 || (!posted && !unposted) ||
    grandTotalSen === null || paidSen === null || grandTotalSen < 0 || paidSen < 0 || paidSen > grandTotalSen ||
    warnings.some((warning) => warning !== 'LEGACY_RETURN_TOTAL')) return null;

  const hasReturns = warnings.includes('LEGACY_RETURN_TOTAL');
  const plainReceipt = purchase.discountSen === 0 && purchase.chargesSen === 0 && purchase.roundOffLegacySen === 0;
  return {
    edit: grants.edit && paidSen === 0 && !hasReturns,
    pay: grants.pay && posted && grandTotalSen > paidSen,
    return: grants.return && posted && paidSen === 0 && plainReceipt && grandTotalSen > 0,
    cancel: grants.cancel && paidSen === 0 && !hasReturns && (unposted || plainReceipt),
  };
}

export function previewPurchaseReturn(
  options: readonly Pick<PurchaseReturnOption, 'id' | 'remaining' | 'unitPriceSen'>[],
  quantities: Readonly<Record<number, string>>,
  documentTotalSen: number,
) {
  const lines: { lineId: number; quantity: number }[] = [];
  let baseQuantity = 0;
  let totalSen = 0;
  for (const option of options) {
    const value = quantities[option.id];
    if (value === undefined || value === '') continue;
    if (!/^[0-9]+$/.test(value)) return null;
    const quantity = Number(value);
    if (!Number.isSafeInteger(quantity) || quantity > option.remaining) return null;
    if (!quantity) continue;
    totalSen += quantity * option.unitPriceSen;
    baseQuantity += quantity;
    if (!Number.isSafeInteger(totalSen) || totalSen > documentTotalSen) return null;
    lines.push({ lineId: option.id, quantity });
  }
  return { lines, baseQuantity, totalSen };
}

type PurchaseDetailCommandReply =
  | { kind: 'committed'; result: PurchaseCommandResult }
  | { kind: 'rejected'; code: string; field?: string }
  | { kind: 'unknown' };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

export function readPurchaseDetailCommandReply(
  status: number,
  body: unknown,
  purchaseId: number,
  expectedVersion: number,
  request: 'lookup' | 'submit',
): PurchaseDetailCommandReply {
  const envelope = record(body);
  const result = record(envelope?.result);
  if (status >= 200 && status < 300 && result?.purchaseId === purchaseId && result.version === expectedVersion + 1 &&
    typeof result.code === 'string' && typeof result.status === 'string' && ['Pending', 'Ordered', 'Received'].includes(result.status) &&
    typeof result.posting === 'string' && ['not-posted', 'posted', 'reversed'].includes(result.posting) &&
    Number.isSafeInteger(result.eventId) && Number.isSafeInteger(result.totalSen) && typeof result.replayed === 'boolean') {
    return { kind: 'committed', result: result as PurchaseCommandResult };
  }
  if (request === 'submit' && [400, 401, 403, 404, 409, 422].includes(status) && typeof envelope?.error === 'string') {
    return { kind: 'rejected', code: envelope.error, ...(typeof envelope.field === 'string' ? { field: envelope.field } : {}) };
  }
  return { kind: 'unknown' };
}
