import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  PurchaseDetail, PurchaseHistoryItem, PurchaseLine, PurchaseLookupPage, PurchasePage, PurchasePageInfo,
  PurchasePayment, PurchaseReadRepository, PurchaseReadScope, PurchaseRelatedPage, PurchaseReturnDetail,
  PurchaseReturnHistory, PurchaseWarning,
} from '@koperasi/application/purchase/history';
import { toMinorUnits } from '@koperasi/domain/money';
import type { PurchaseLookup, PurchasePagination, PurchaseQuery } from '@koperasi/domain/purchase/history';
import { escapeSqlLike } from '@koperasi/domain/sales/history';
import { prisma } from '../db/prisma.ts';

type Money = Prisma.Decimal | string | null;
type Count = number | bigint | null;
type HeaderRow = {
  id: number; purchase_code: string; reference_no: string; purchase_date: string | null; purchase_status: string;
  supplier_id: number; supplier_name: string | null; supplier_code: string | null; jenis_pembelian: string;
  payment_type: string; payment_status: string; due_date: string | null; record_status: number; return_bit: string | null;
  grand_total: Money; paid_amount: Money; product_count?: Count; line_count?: Count; base_qty?: Count | Prisma.Decimal;
};
type DetailRow = HeaderRow & {
  purchase_note: string; faktur_pajak: number; subtotal: Money; discount: Money; charges: Money; round_off: Money;
};
type LineRow = {
  id: number; item_id: number; item_name: string | null; item_code: string | null; purchase_qty: number;
  unit_perpack: number; price_per_unit: Money; purchase_price: Money; tax_amt: Money; discount_amt: Money; total_cost: Money;
  expiry_date: string | null; purchase_status: string; record_status: number;
};
type CountRow = { total: Count };
type SummaryRow = {
  document_count: Count; received_total: Money; outstanding_total: Money; received_missing: Count; outstanding_missing: Count;
};
type LineFacts = CountRow & {
  products: Count; base_qty: Count | Prisma.Decimal; missing_products: Count; status_mismatches: Count;
  invalid_quantities: Count; missing_amounts: Count; line_total: Money;
};
type ReturnRow = {
  id: number; return_code: string; return_date: string | null; return_status: string;
  payment_status: string; grand_total: Money; paid_amount: Money; konsinyasi: number;
};
type PaymentRow = { id: number; payment_date: string | null; payment_type: string; payment: Money; status: number };
type EventRow = {
  id: bigint; version: number; actor_id: number; operation: string;
  reason: string; source_table: string; source_id: bigint; reversal_of: bigint | null; event_time: string;
};
type DocRow = { version: number | bigint; state: string };
type ProductRow = {
  id: number; item_name: string; item_code: string; sku: string; custom_barcode: string; custom_barcode_pack: string;
  unit_match: Count; pack_match: Count; unit_perpack: number; stock: number; purchase_price: Money; tax_id: number; tax_type: string; tax_rate: Money;
};
type SupplierRow = { id: number; supplier_name: string; supplier_code: string };

const LIMIT_LOOKUP = 20;
const LIMIT_EVENTS = 50;
const MAX_AMOUNT = '90071992547409.91';
type QueryDatabase = Pick<PrismaClient, '$queryRaw'>;
type ReadDatabase = QueryDatabase & Partial<Pick<PrismaClient, '$transaction'>>;

function money(value: Money | undefined): number | null {
  if (value == null) return null;
  try { return toMinorUnits(typeof value === 'string' ? value : value.toFixed(2)); }
  catch { return null; }
}

function storedDate(value: string | null): string | null {
  return value && !value.startsWith('0000-') ? value : null;
}

function validUnits(value: number): number | null {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function safeQuantity(value: unknown): number | null {
  if (value == null) return null;
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) ? quantity : null;
}

function offset({ page, pageSize }: PurchasePagination): number { return (page - 1) * pageSize; }
function pageInfo(page: PurchasePagination, total: number, size: number): PurchasePageInfo {
  return { ...page, total, hasNext: size > 0 && offset(page) + size < total && offset(page) + page.pageSize <= 100_000 };
}

function headerColumns(viewPrices: boolean) {
  return Prisma.sql`p.id, p.purchase_code, p.reference_no, DATE_FORMAT(p.purchase_date,'%Y-%m-%d') AS purchase_date,
    p.purchase_status, p.supplier_id, s.supplier_name, s.supplier_code, p.jenis_pembelian, p.payment_type,
    p.payment_status, DATE_FORMAT(p.term_of_payment,'%Y-%m-%d') AS due_date, p.status AS record_status, p.return_bit,
    ${viewPrices ? Prisma.sql`CAST(p.grand_total AS DECIMAL(18,2)) AS grand_total, CAST(p.paid_amount AS DECIMAL(18,2)) AS paid_amount`
      : Prisma.sql`NULL AS grand_total, NULL AS paid_amount`}`;
}

const supplierJoin = Prisma.sql`LEFT JOIN db_suppliers s ON s.id = p.supplier_id AND s.company_id = p.company_id`;
const productJoin = Prisma.sql`LEFT JOIN db_items i ON i.id = l.item_id AND i.company_id = l.company_id`;

function filters(companyId: number, query: PurchaseQuery) {
  const where = [Prisma.sql`p.company_id = ${companyId}`, Prisma.sql`p.purchase_date >= ${query.from} AND p.purchase_date <= ${query.to}`];
  if (query.supplierId !== null) where.push(Prisma.sql`p.supplier_id = ${query.supplierId}`);
  if (query.status) where.push(Prisma.sql`p.purchase_status = ${query.status}`);
  if (query.paymentStatus) where.push(Prisma.sql`p.payment_status = ${query.paymentStatus}`);
  if (query.kind) where.push(Prisma.sql`p.jenis_pembelian = ${query.kind}`);
  if (query.terms) where.push(Prisma.sql`p.payment_type = ${query.terms}`);
  if (query.q) {
    const pattern = `%${escapeSqlLike(query.q)}%`;
    where.push(Prisma.sql`(p.purchase_code LIKE ${pattern} ESCAPE '!' OR p.reference_no LIKE ${pattern} ESCAPE '!'
      OR s.supplier_name LIKE ${pattern} ESCAPE '!' OR s.supplier_code LIKE ${pattern} ESCAPE '!')`);
  }
  return Prisma.join(where, ' AND ');
}

const orders: Record<PurchaseQuery['sort'], Prisma.Sql> = {
  newest: Prisma.sql`purchase_date DESC, id DESC`,
  oldest: Prisma.sql`purchase_date ASC, id ASC`,
  code: Prisma.sql`purchase_code ASC, id ASC`,
  supplier: Prisma.sql`supplier_name IS NULL, supplier_name ASC, id ASC`,
  total: Prisma.sql`grand_total DESC, id DESC`,
};

function header(row: HeaderRow, viewPrices: boolean): PurchaseHistoryItem {
  const warnings: PurchaseWarning[] = [];
  const grandTotalSen = viewPrices ? money(row.grand_total) : null;
  const paidSen = viewPrices ? money(row.paid_amount) : null;
  if (!row.supplier_name?.trim()) warnings.push('SUPPLIER_UNAVAILABLE');
  if (viewPrices && (grandTotalSen === null || paidSen === null)) warnings.push('MONEY_UNAVAILABLE');
  if (grandTotalSen !== null && grandTotalSen < 0) warnings.push('NEGATIVE_TOTAL');
  if (viewPrices && row.return_bit && row.return_bit !== '0') warnings.push('LEGACY_RETURN_TOTAL');
  const lineCount = Number(row.line_count ?? 0);
  if (lineCount === 0) warnings.push('NO_LINES');
  return {
    id: row.id, code: row.purchase_code, reference: row.reference_no, date: storedDate(row.purchase_date), status: row.purchase_status,
    supplierId: row.supplier_id, supplierName: row.supplier_name?.trim() || null, supplierCode: row.supplier_code?.trim() || null,
    kind: row.jenis_pembelian, terms: row.payment_type, dueDate: storedDate(row.due_date), paymentStatus: row.payment_status,
    recordStatus: row.record_status, productCount: Number(row.product_count ?? 0), lineCount,
    baseQuantity: lineCount ? safeQuantity(row.base_qty) : null, grandTotalSen, paidSen, warnings,
  };
}

function line(row: LineRow): PurchaseLine {
  return {
    id: row.id, productId: row.item_id, productName: row.item_name?.trim() || null, currentCode: row.item_code?.trim() || null,
    quantity: safeQuantity(row.purchase_qty), unitsPerPack: validUnits(row.unit_perpack),
    unitPriceSen: money(row.price_per_unit), storedCostSen: money(row.purchase_price), taxSen: money(row.tax_amt),
    discountSen: money(row.discount_amt), totalSen: money(row.total_cost), expiryDate: storedDate(row.expiry_date),
    status: row.purchase_status, recordStatus: row.record_status,
  };
}

function returned(row: ReturnRow): PurchaseReturnHistory {
  return {
    id: row.id, code: row.return_code, date: storedDate(row.return_date), status: row.return_status,
    paymentStatus: row.payment_status, totalSen: money(row.grand_total), paidSen: money(row.paid_amount), consignment: row.konsinyasi === 1,
  };
}

function resultSet<T>(rows: T[]) {
  return { items: rows.slice(0, LIMIT_LOOKUP), truncated: rows.length > LIMIT_LOOKUP };
}

export class PrismaPurchaseReadRepository implements PurchaseReadRepository {
  private readonly db: ReadDatabase;
  private readonly metadata: boolean;
  constructor(db: ReadDatabase = prisma, metadata = process.env.PURCHASE_METADATA_READS === '1') {
    this.db = db;
    this.metadata = metadata;
  }

  private snapshot<T>(read: (db: QueryDatabase) => Promise<T>): Promise<T> {
    return this.db.$transaction
      ? this.db.$transaction(read, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
      : read(this.db);
  }

  list(scope: PurchaseReadScope, query: PurchaseQuery): Promise<PurchasePage> {
    return this.snapshot((db) => this.readPage(db, scope, query));
  }

  private async readPage(db: QueryDatabase, { companyId, viewPrices }: PurchaseReadScope, query: PurchaseQuery): Promise<PurchasePage> {
    const where = filters(companyId, query);
    const order = orders[!viewPrices && query.sort === 'total' ? 'newest' : query.sort];
    const validTotal = Prisma.sql`p.grand_total IS NOT NULL AND ABS(p.grand_total) <= ${MAX_AMOUNT}`;
    const validDue = Prisma.sql`${validTotal} AND p.grand_total >= 0 AND p.paid_amount IS NOT NULL
      AND p.paid_amount >= 0 AND p.paid_amount <= p.grand_total`;
    const received = Prisma.sql`p.status = 1 AND p.purchase_status = 'Received'`;
    const dueEligible = Prisma.sql`${received} AND p.jenis_pembelian = 'Reguler'`;
    const financialSummary = viewPrices ? Prisma.sql`
      CAST(COALESCE(SUM(CASE WHEN ${received} AND ${validTotal} THEN CAST(p.grand_total AS DECIMAL(18,2)) ELSE 0 END),0) AS DECIMAL(28,2)) AS received_total,
      COUNT(CASE WHEN ${received} AND NOT (${validTotal}) THEN 1 END) AS received_missing,
      CAST(COALESCE(SUM(CASE WHEN ${dueEligible} AND ${validDue}
        THEN CAST(p.grand_total AS DECIMAL(18,2)) - CAST(p.paid_amount AS DECIMAL(18,2)) ELSE 0 END),0) AS DECIMAL(28,2)) AS outstanding_total,
      COUNT(CASE WHEN ${dueEligible} AND NOT (${validDue}) THEN 1 END) AS outstanding_missing`
      : Prisma.sql`NULL AS received_total, 0 AS received_missing, NULL AS outstanding_total, 0 AS outstanding_missing`;
    const [amounts, rows] = await Promise.all([
      db.$queryRaw<SummaryRow[]>(Prisma.sql`SELECT COUNT(*) AS document_count, ${financialSummary}
        FROM db_purchase p ${supplierJoin} WHERE ${where}`),
      db.$queryRaw<HeaderRow[]>(Prisma.sql`WITH page_headers AS (
        SELECT ${headerColumns(viewPrices)} FROM db_purchase p ${supplierJoin} WHERE ${where}
        ORDER BY ${order} LIMIT ${query.pageSize} OFFSET ${offset(query)}
      ), line_stats AS (
        SELECT l.purchase_id, COUNT(*) AS line_count, COUNT(DISTINCT l.item_id) AS product_count,
          CASE WHEN SUM(l.purchase_qty <= 0) = 0 THEN SUM(l.purchase_qty) END AS base_qty
        FROM db_purchaseitems l INNER JOIN page_headers h ON h.id = l.purchase_id
        WHERE l.company_id = ${companyId} GROUP BY l.purchase_id
      )
      SELECT h.*, stats.line_count, stats.product_count, stats.base_qty FROM page_headers h
      LEFT JOIN line_stats stats ON stats.purchase_id = h.id ORDER BY ${order}`),
    ]);
    const summary = amounts[0];
    const receivedIncompleteCount = Number(summary?.received_missing ?? 0);
    const outstandingIncompleteCount = Number(summary?.outstanding_missing ?? 0);
    return {
      items: rows.map((row) => header(row, viewPrices)),
      pagination: pageInfo(query, Number(summary?.document_count ?? 0), rows.length),
      pricesVisible: viewPrices,
      summary: {
        receivedTotalSen: receivedIncompleteCount ? null : money(summary?.received_total),
        outstandingTotalSen: outstandingIncompleteCount ? null : money(summary?.outstanding_total),
        receivedIncompleteCount, outstandingIncompleteCount, outstandingCoverage: 'active-received-regular',
      },
    };
  }

  find(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseDetail | null> {
    return this.snapshot((db) => this.readDetail(db, companyId, id, page));
  }

  private async readDetail(db: QueryDatabase, companyId: number, id: number, page: PurchasePagination): Promise<PurchaseDetail | null> {
    const [row] = await db.$queryRaw<DetailRow[]>(Prisma.sql`SELECT ${headerColumns(true)}, p.purchase_note, p.faktur_pajak,
      CAST(p.subtotal AS DECIMAL(18,2)) AS subtotal, CAST(p.tot_discount_to_all_amt AS DECIMAL(18,2)) AS discount,
      CAST(p.other_charges_amt AS DECIMAL(18,2)) AS charges, CAST(p.round_off AS DECIMAL(18,2)) AS round_off
      FROM db_purchase p ${supplierJoin} WHERE p.company_id = ${companyId} AND p.id = ${id} LIMIT 1`);
    if (!row) return null;
    const [factsRows, lineRows, returnGroups, meta] = await Promise.all([
      db.$queryRaw<LineFacts[]>(Prisma.sql`SELECT COUNT(*) AS total, COUNT(DISTINCT l.item_id) AS products,
        CASE WHEN SUM(l.purchase_qty <= 0) = 0 THEN SUM(l.purchase_qty) END AS base_qty,
        SUM(i.id IS NULL OR TRIM(i.item_name) = '') AS missing_products,
        SUM(l.purchase_status <> ${row.purchase_status}) AS status_mismatches,
        SUM(l.purchase_qty <= 0 OR l.unit_perpack <= 0) AS invalid_quantities,
        SUM(l.total_cost IS NULL OR l.purchase_price IS NULL OR ABS(l.total_cost) > ${MAX_AMOUNT}
          OR ABS(l.purchase_price) > ${MAX_AMOUNT} OR ABS(l.price_per_unit) > ${MAX_AMOUNT}) AS missing_amounts,
        CAST(SUM(CAST(l.total_cost AS DECIMAL(18,2))) AS DECIMAL(28,2)) AS line_total
        FROM db_purchaseitems l ${productJoin} WHERE l.company_id = ${companyId} AND l.purchase_id = ${id}`),
      db.$queryRaw<LineRow[]>(Prisma.sql`SELECT l.id, l.item_id, i.item_name, i.item_code, l.purchase_qty, l.unit_perpack,
        CAST(l.price_per_unit AS DECIMAL(18,2)) AS price_per_unit, CAST(l.purchase_price AS DECIMAL(18,2)) AS purchase_price,
        CAST(l.tax_amt AS DECIMAL(18,2)) AS tax_amt, CAST(l.discount_amt AS DECIMAL(18,2)) AS discount_amt,
        CAST(l.total_cost AS DECIMAL(18,2)) AS total_cost, DATE_FORMAT(l.expire_date,'%Y-%m-%d') AS expiry_date,
        l.purchase_status, l.status AS record_status
        FROM db_purchaseitems l ${productJoin}
        WHERE l.company_id = ${companyId} AND l.purchase_id = ${id} ORDER BY l.id LIMIT ${page.pageSize} OFFSET ${offset(page)}`),
      db.$queryRaw<{ excess: Count }[]>(Prisma.sql`SELECT 1 AS excess
        FROM db_purchaseitemsreturn r INNER JOIN db_purchasereturn pr
          ON pr.id = r.return_id AND pr.company_id = r.company_id AND pr.purchase_id = r.purchase_id
        LEFT JOIN (
          SELECT item_id, SUM(purchase_qty) AS qty FROM db_purchaseitems
          WHERE company_id = ${companyId} AND purchase_id = ${id} GROUP BY item_id
        ) lq ON lq.item_id = r.item_id
        WHERE r.company_id = ${companyId} AND r.purchase_id = ${id}
        GROUP BY r.item_id, lq.qty HAVING SUM(r.return_qty) > COALESCE(lq.qty,0) LIMIT 1`),
      this.readMetadata(db, companyId, id),
    ]);
    const facts = factsRows[0];
    const count = Number(facts?.total ?? 0);
    const purchase = header({ ...row, line_count: count, base_qty: facts?.base_qty, product_count: facts?.products }, true);
    const warnings = purchase.warnings;
    if (Number(facts?.missing_products ?? 0)) warnings.push('PRODUCTS_UNAVAILABLE');
    if (Number(facts?.status_mismatches ?? 0)) warnings.push('LINE_STATUS_MISMATCH');
    if (Number(facts?.invalid_quantities ?? 0)) warnings.push('INVALID_LINE_UNITS');
    const subtotalSen = money(row.subtotal);
    const lineTotalSen = money(facts?.line_total);
    if (subtotalSen !== null && lineTotalSen !== null && !Number(facts?.missing_amounts ?? 0) && subtotalSen !== lineTotalSen) {
      warnings.push('STORED_TOTAL_MISMATCH');
    }
    if ((Number(facts?.missing_amounts ?? 0) || subtotalSen === null) && !warnings.includes('MONEY_UNAVAILABLE')) warnings.push('MONEY_UNAVAILABLE');
    if (returnGroups.length) warnings.push('RETURN_QUANTITY_EXCEEDS_PURCHASE');
    if (!meta.events.length) warnings.push('POSTING_HISTORY_UNAVAILABLE');
    const state = meta.doc?.state;
    const posting = state === 'posted' || state === 'reversed' || state === 'not-posted' ? state
      : row.purchase_status === 'Received' && row.record_status === 1 ? 'legacy-received'
        : ['Ordered', 'Pending'].includes(row.purchase_status) ? 'not-posted' : 'unknown';
    return {
      purchase: {
        ...purchase, note: row.purchase_note, supplierTaxInvoice: row.faktur_pajak === 1, subtotalSen,
        discountSen: money(row.discount), chargesSen: money(row.charges), roundOffLegacySen: money(row.round_off),
      },
      lines: lineRows.map(line), linePagination: pageInfo(page, count, lineRows.length), version: meta.doc ? Number(meta.doc.version) : null,
      posting, allowedActions: ['view'], events: meta.events, eventsTruncated: meta.truncated, warnings,
    };
  }

  private async readMetadata(db: QueryDatabase, companyId: number, id: number) {
    if (!this.metadata) return { doc: null, events: [], truncated: false };
    const [doc] = await db.$queryRaw<DocRow[]>(Prisma.sql`SELECT version, state FROM nx_purchase_document
      WHERE company_id = ${companyId} AND purchase_id = ${id} LIMIT 1`);
    if (!doc) return { doc: null, events: [], truncated: false };
    const rows = await db.$queryRaw<EventRow[]>(Prisma.sql`SELECT id, version, actor_id, operation, reason, source_table,
      source_id, reversal_of, DATE_FORMAT(created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS event_time
      FROM nx_purchase_event WHERE company_id = ${companyId} AND purchase_id = ${id} AND version <= ${doc.version}
      ORDER BY version DESC LIMIT ${LIMIT_EVENTS + 1}`);
    return {
      doc, truncated: rows.length > LIMIT_EVENTS,
      events: rows.slice(0, LIMIT_EVENTS).map((event) => ({
        id: String(event.id), version: Number(event.version), actorId: event.actor_id, operation: event.operation, reason: event.reason,
        sourceTable: event.source_table, sourceId: String(event.source_id), reversalOf: event.reversal_of == null ? null : String(event.reversal_of),
        at: event.event_time,
      })),
    };
  }

  async lookups(companyId: number, { type, q }: PurchaseLookup): Promise<PurchaseLookupPage> {
    const prefix = `${escapeSqlLike(q)}%`;
    const contains = `%${prefix}`;
    if (type === 'supplier') {
      const rows = await this.db.$queryRaw<SupplierRow[]>(Prisma.sql`SELECT id, supplier_name, supplier_code
        FROM db_suppliers WHERE company_id = ${companyId} AND status = 1
        AND (supplier_code LIKE ${prefix} ESCAPE '!' OR supplier_name LIKE ${contains} ESCAPE '!')
        ORDER BY (supplier_code = ${q}) DESC, supplier_name, id LIMIT ${LIMIT_LOOKUP + 1}`);
      return { type, ...resultSet(rows.map((row) => ({ id: row.id, name: row.supplier_name, code: row.supplier_code }))), ambiguous: false };
    }

    const projection = Prisma.sql`SELECT i.id, item_name, item_code, sku, custom_barcode, custom_barcode_pack,
      custom_barcode = ${q} AS unit_match, custom_barcode_pack = ${q} AS pack_match, unit_perpack, stock,
      CAST(i.purchase_price AS DECIMAL(18,2)) AS purchase_price, i.tax_id, i.tax_type, CAST(t.tax AS DECIMAL(18,2)) AS tax_rate
      FROM db_items i LEFT JOIN db_tax t ON t.id = i.tax_id AND t.status = 1
      WHERE i.company_id = ${companyId} AND i.status = 1 AND i.type = 'Produk Jadi' AND i.custom_barcode <> 'SALDOPPOB'`;
    const exact = await this.db.$queryRaw<ProductRow[]>(Prisma.sql`${projection}
      AND (custom_barcode = ${q} OR custom_barcode_pack = ${q}) ORDER BY item_name, i.id LIMIT ${LIMIT_LOOKUP + 1}`);
    const rows = exact.length ? exact : await this.db.$queryRaw<ProductRow[]>(Prisma.sql`${projection}
      AND (sku LIKE ${prefix} ESCAPE '!' OR item_code LIKE ${prefix} ESCAPE '!' OR item_name LIKE ${contains} ESCAPE '!')
      ORDER BY (sku = ${q} OR item_code = ${q}) DESC, (item_name LIKE ${prefix} ESCAPE '!') DESC, item_name, i.id LIMIT ${LIMIT_LOOKUP + 1}`);
    const items = rows.map((row) => ({
      id: row.id, name: row.item_name, code: row.item_code, sku: row.sku, unitBarcode: row.custom_barcode, packBarcode: row.custom_barcode_pack,
      match: Number(row.unit_match) ? (Number(row.pack_match) ? 'both' : 'unit') as 'both' | 'unit'
        : Number(row.pack_match) ? 'pack' as const : 'text' as const,
      unitsPerPack: validUnits(row.unit_perpack), stock: row.stock, costSen: money(row.purchase_price), taxId: row.tax_id, taxType: row.tax_type, taxRateBps: money(row.tax_rate),
    }));
    return { type, ...resultSet(items), ambiguous: exact.length > 1 || items.some((item) => item.match === 'both') };
  }

  async purchaseReference(companyId: number, id: number): Promise<string | null> {
    const [row] = await this.db.$queryRaw<{ purchase_code: string }[]>(Prisma.sql`SELECT purchase_code FROM db_purchase
      WHERE company_id = ${companyId} AND id = ${id} LIMIT 1`);
    return row?.purchase_code ?? null;
  }

  private async hasParent(companyId: number, id: number): Promise<boolean> {
    const rows = await this.db.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM db_purchase WHERE company_id = ${companyId} AND id = ${id} LIMIT 1`);
    return rows.length > 0;
  }

  async payments(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseRelatedPage<PurchasePayment> | null> {
    if (!await this.hasParent(companyId, id)) return null;
    const where = Prisma.sql`FROM db_purchasepayments WHERE company_id = ${companyId} AND purchase_id = ${id}`;
    const [counts, rows] = await Promise.all([
      this.db.$queryRaw<CountRow[]>(Prisma.sql`SELECT COUNT(*) AS total ${where}`),
      this.db.$queryRaw<PaymentRow[]>(Prisma.sql`SELECT id, DATE_FORMAT(payment_date,'%Y-%m-%d') AS payment_date, payment_type,
        CAST(payment AS DECIMAL(18,2)) AS payment, status ${where}
        ORDER BY payment_date DESC, id DESC LIMIT ${page.pageSize} OFFSET ${offset(page)}`),
    ]);
    return {
      items: rows.map((row) => ({ id: row.id, date: storedDate(row.payment_date), method: row.payment_type, amountSen: money(row.payment), recordStatus: row.status })),
      pagination: pageInfo(page, Number(counts[0]?.total ?? 0), rows.length),
    };
  }

  async returns(companyId: number, id: number, page: PurchasePagination): Promise<PurchaseRelatedPage<PurchaseReturnHistory> | null> {
    if (!await this.hasParent(companyId, id)) return null;
    const where = Prisma.sql`FROM db_purchasereturn WHERE company_id = ${companyId} AND purchase_id = ${id}`;
    const [counts, rows] = await Promise.all([
      this.db.$queryRaw<CountRow[]>(Prisma.sql`SELECT COUNT(*) AS total ${where}`),
      this.db.$queryRaw<ReturnRow[]>(Prisma.sql`SELECT id, return_code, DATE_FORMAT(return_date,'%Y-%m-%d') AS return_date,
        return_status, payment_status, grand_total, paid_amount, konsinyasi ${where}
        ORDER BY return_date DESC, id DESC LIMIT ${page.pageSize} OFFSET ${offset(page)}`),
    ]);
    return { items: rows.map(returned), pagination: pageInfo(page, Number(counts[0]?.total ?? 0), rows.length) };
  }

  async findReturn(companyId: number, id: number, returnId: number, page: PurchasePagination): Promise<PurchaseReturnDetail | null> {
    if (!await this.hasParent(companyId, id)) return null;
    const [row] = await this.db.$queryRaw<ReturnRow[]>(Prisma.sql`SELECT id, return_code, DATE_FORMAT(return_date,'%Y-%m-%d') AS return_date,
      return_status, payment_status, grand_total, paid_amount, konsinyasi FROM db_purchasereturn
      WHERE company_id = ${companyId} AND purchase_id = ${id} AND id = ${returnId} LIMIT 1`);
    if (!row) return null;
    const where = Prisma.sql`WHERE l.company_id = ${companyId} AND l.purchase_id = ${id} AND l.return_id = ${returnId}`;
    const [counts, rows] = await Promise.all([
      this.db.$queryRaw<CountRow[]>(Prisma.sql`SELECT COUNT(*) AS total FROM db_purchaseitemsreturn l ${where}`),
      this.db.$queryRaw<{ id: number; item_id: number; item_name: string | null; return_qty: number; price_per_unit: Money; total_cost: Money }[]>(
        Prisma.sql`SELECT l.id, l.item_id, i.item_name, l.return_qty, l.price_per_unit, l.total_cost
          FROM db_purchaseitemsreturn l ${productJoin} ${where}
          ORDER BY l.id LIMIT ${page.pageSize} OFFSET ${offset(page)}`),
    ]);
    return {
      document: returned(row),
      lines: {
        items: rows.map((item) => ({
          id: item.id, productId: item.item_id, productName: item.item_name?.trim() || null, quantity: safeQuantity(item.return_qty),
          unitPriceSen: money(item.price_per_unit), totalSen: money(item.total_cost),
        })),
        pagination: pageInfo(page, Number(counts[0]?.total ?? 0), rows.length),
      },
    };
  }
}
