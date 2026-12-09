import { PURCHASE_STATUSES, PurchaseError, purchaseId, purchaseQuantity, type PurchaseStatus } from './contracts.ts';

export type PurchaseTransition = 'save' | 'receive' | 'correct';

export function assertPurchaseTransition(from: PurchaseStatus | null, to: PurchaseStatus, operation: PurchaseTransition = 'save'): void {
  if (!PURCHASE_STATUSES.includes(to) || (from !== null && !PURCHASE_STATUSES.includes(from))) {
    throw new PurchaseError('INVALID_TRANSITION', 'status');
  }
  const unposted = from !== null && from !== 'Received';
  const allowed = (operation === 'save' && (from === null || (unposted && to !== 'Received'))) ||
    (operation === 'receive' && unposted && to === 'Received') ||
    (operation === 'correct' && from === 'Received' && to === 'Received');
  if (!allowed) throw new PurchaseError('INVALID_TRANSITION', 'status');
}

export type PurchaseStockLine = { itemId: number; quantity: number; returnedQuantity?: number };
export type PurchaseStockSnapshot = {
  status: PurchaseStatus;
  lines: readonly PurchaseStockLine[];
  stockEligible?: boolean;
};
export type PurchaseStockDelta = { itemId: number; delta: number };

function receivedByItem(snapshot: PurchaseStockSnapshot | null): Map<number, number> {
  const result = new Map<number, number>();
  if (snapshot?.status !== 'Received' || snapshot.stockEligible === false) return result;
  for (const line of snapshot.lines) {
    const itemId = purchaseId(line.itemId, 'itemId');
    const quantity = purchaseQuantity(line.quantity, 'quantity');
    const returned = line.returnedQuantity === undefined ? 0 : purchaseQuantity(line.returnedQuantity, 'returnedQuantity', 0);
    if (returned > quantity) throw new PurchaseError('RETURN_QUANTITY_EXCEEDED', 'returnedQuantity');
    const received = (result.get(itemId) ?? 0) + (quantity - returned);
    result.set(itemId, purchaseQuantity(received, 'quantity', 0));
  }
  return result;
}

export function purchaseStockDeltas(previous: PurchaseStockSnapshot | null, next: PurchaseStockSnapshot | null): PurchaseStockDelta[] {
  const before = receivedByItem(previous);
  const after = receivedByItem(next);
  const itemIds = [...new Set([...before.keys(), ...after.keys()])].sort((left, right) => left - right);
  return itemIds
    .map((itemId) => ({ itemId, delta: (after.get(itemId) ?? 0) - (before.get(itemId) ?? 0) }))
    .filter(({ delta }) => delta !== 0);
}
