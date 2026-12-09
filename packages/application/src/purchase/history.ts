import type { PurchaseLookup, PurchasePagination, PurchaseQuery } from '@koperasi/domain/purchase/history';

export type PurchaseWarning =
  | 'SUPPLIER_UNAVAILABLE' | 'PRODUCTS_UNAVAILABLE' | 'NO_LINES' | 'LINE_STATUS_MISMATCH'
  | 'INVALID_LINE_UNITS' | 'MONEY_UNAVAILABLE' | 'NEGATIVE_TOTAL' | 'LEGACY_RETURN_TOTAL'
  | 'POSTING_HISTORY_UNAVAILABLE' | 'STORED_TOTAL_MISMATCH' | 'RETURN_QUANTITY_EXCEEDS_PURCHASE';

export type PurchaseReadScope = { companyId: number; viewPrices: boolean };
export type PurchasePageInfo = PurchasePagination & { total: number; hasNext: boolean };
export type PurchaseRelatedPage<Row> = { items: Row[]; pagination: PurchasePageInfo };
export type PurchaseHistoryItem = {
  id: number; code: string; reference: string; date: string | null; status: string;
  supplierId: number; supplierName: string | null; supplierCode: string | null;
  kind: string; terms: string; dueDate: string | null; paymentStatus: string; recordStatus: number;
  productCount: number; lineCount: number; baseQuantity: number | null;
  grandTotalSen: number | null; paidSen: number | null; warnings: PurchaseWarning[];
};
export type PurchaseSummary = {
  receivedTotalSen: number | null; outstandingTotalSen: number | null;
  receivedIncompleteCount: number; outstandingIncompleteCount: number;
  outstandingCoverage: 'active-received-regular';
};
export type PurchasePage = PurchaseRelatedPage<PurchaseHistoryItem> & {
  summary: PurchaseSummary;
  pricesVisible: boolean;
};
export type PurchaseLine = {
  id: number; productId: number; productName: string | null; currentCode: string | null;
  quantity: number | null; unitsPerPack: number | null; unitPriceSen: number | null;
  storedCostSen: number | null; taxSen: number | null; discountSen: number | null; totalSen: number | null;
  expiryDate: string | null; status: string; recordStatus: number;
};
export type PurchaseEvent = {
  id: string; version: number; actorId: number; operation: string;
  reason: string; sourceTable: string; sourceId: string; reversalOf: string | null; at: string;
};
export type PurchaseDetail = {
  purchase: PurchaseHistoryItem & {
    note: string; supplierTaxInvoice: boolean; subtotalSen: number | null; discountSen: number | null;
    chargesSen: number | null; roundOffLegacySen: number | null;
  };
  lines: PurchaseLine[];
  linePagination: PurchasePageInfo;
  version: number | null;
  posting: 'posted' | 'not-posted' | 'reversed' | 'legacy-received' | 'unknown';
  allowedActions: ['view'];
  events: PurchaseEvent[];
  eventsTruncated: boolean;
  warnings: PurchaseWarning[];
};
export type PurchasePayment = {
  id: number; date: string | null; method: string; amountSen: number | null; recordStatus: number;
};
export type PurchaseReturnHistory = {
  id: number; code: string; date: string | null; status: string; paymentStatus: string;
  totalSen: number | null; paidSen: number | null; consignment: boolean;
};
export type PurchaseReturnLine = {
  id: number; productId: number; productName: string | null;
  quantity: number | null; unitPriceSen: number | null; totalSen: number | null;
};
export type PurchaseReturnDetail = { document: PurchaseReturnHistory; lines: PurchaseRelatedPage<PurchaseReturnLine> };

export type PurchaseSupplier = { id: number; name: string; code: string };
export type PurchaseProduct = PurchaseSupplier & {
  sku: string; unitBarcode: string; packBarcode: string; match: 'unit' | 'pack' | 'both' | 'text';
  unitsPerPack: number | null; stock: number; costSen: number | null; taxId: number; taxType: string; taxRateBps: number | null;
};
type LookupItems<T> = { items: T[]; ambiguous: boolean; truncated: boolean };
export type PurchaseLookupPage =
  | ({ type: 'supplier' } & LookupItems<PurchaseSupplier>)
  | ({ type: 'product' } & LookupItems<PurchaseProduct>);

export interface PurchaseReadRepository {
  list(scope: PurchaseReadScope, query: PurchaseQuery): Promise<PurchasePage>;
  find(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseDetail | null>;
  lookups(companyId: number, query: PurchaseLookup): Promise<PurchaseLookupPage>;
  payments(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseRelatedPage<PurchasePayment> | null>;
  returns(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseRelatedPage<PurchaseReturnHistory> | null>;
  findReturn(companyId: number, id: number, returnId: number, page: PurchasePagination): Promise<PurchaseReturnDetail | null>;
}
