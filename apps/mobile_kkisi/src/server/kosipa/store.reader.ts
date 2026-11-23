import { dec, query, txt, type Db } from './sql.ts';
import { senOf } from '../../lib/utils/money.ts';

// TOKO (POS) reads for one member. Store credit uses EXACTLY the POS credit-usage rule (kosipa-member.repository.ts storeCredit
// and sales-return-ledger.ts kreditReturnedSen): Kredit + Final sales this business month, all branches, minus their returns.

export async function readCreditUsage(db: Db, nik: string, monthStart: string, monthEnd: string): Promise<{ spent: string; returned: string }> {
  const [spent] = await query<{ amount: string }>(db, `SELECT CAST(COALESCE(SUM(CAST(grand_total AS DECIMAL(18,2))), 0) AS DECIMAL(18,2)) AS amount FROM db_sales
    WHERE nik_kar = ? AND payment_type = 'Kredit' AND sales_status = 'Final' AND sales_date >= ? AND sales_date < ?`, [nik, monthStart, monthEnd]);
  const [ret] = await query<{ amount: string }>(db, `SELECT CAST(COALESCE(SUM(CAST(r.grand_total AS DECIMAL(18,2))), 0) AS DECIMAL(18,2)) AS amount
    FROM db_salesreturn r JOIN db_sales s ON s.id = r.sales_id AND s.company_id = r.company_id
    WHERE s.nik_kar = ? AND s.payment_type = 'Kredit' AND s.sales_status = 'Final' AND s.sales_date >= ? AND s.sales_date < ?
      AND r.payment_type = 'Kredit' AND r.return_status = 'Return' AND r.status = 1`, [nik, monthStart, monthEnd]);
  return { spent: spent?.amount ?? '0.00', returned: ret?.amount ?? '0.00' };
}

/** PPOB paid from the member's PPOB limit this business month: legacy hak_kewajiban_m (payroll) and docs/legacy-reference/06
 *  "For PPOB Credit" — smartkkisi `orders` with ppob = 1, pay_by_wallet, delivered. */
export async function readPpobUsage(db: Db, nik: string, monthStart: string, monthEnd: string): Promise<string> {
  const [r] = await query<{ amount: string }>(db, `SELECT CAST(COALESCE(SUM(CAST(order_amount AS DECIMAL(18,2))), 0) AS DECIMAL(18,2)) AS amount FROM orders
    WHERE nik_kar = ? AND ppob = 1 AND payment_method = 'pay_by_wallet' AND order_status = 'delivered' AND created_at >= ? AND created_at < ?`, [nik, monthStart, monthEnd]);
  return r?.amount ?? '0.00';
}

export type SaleRow = { id: number; code: string; date: string; total: string; status: string; paymentType: string; store: string | null; companyId: number; ppob: boolean; ppobType: string | null; cashPos?: boolean; returnedAmount?: string };

type SqlSale = Record<string, string | null>;
const saleColumns = `s.id, s.sales_code, ${txt('s.sales_date')} AS sales_date, ${dec('s.grand_total')} AS total, s.sales_status, s.payment_type,
  s.company_id, c.company_name, s.ppob, s.ppob_type`;
const saleRow = (x: SqlSale): SaleRow => ({ id: Number(x.id), code: x.sales_code ?? '', date: x.sales_date ?? '', total: x.total ?? '0.00', status: x.sales_status ?? '', paymentType: x.payment_type ?? '',
  store: x.company_name, companyId: Number(x.company_id), ppob: Number(x.ppob) === 1, ppobType: x.ppob_type });

/** The member's POS sales (db_sales), newest first. `kreditOnly` + month window = the credit history of the Saldo screen. */
export async function readSales(db: Db, nikKeys: string[], opts: { from?: string; toExclusive?: string; kreditOnly?: boolean; limit: number }): Promise<SaleRow[]> {
  const params: unknown[] = [nikKeys];
  let where = 's.nik_kar IN (?)';
  if (opts.from) { where += ' AND s.sales_date >= ?'; params.push(opts.from); }
  if (opts.toExclusive) { where += ' AND s.sales_date < ?'; params.push(opts.toExclusive); }
  if (opts.kreditOnly) where += " AND s.payment_type = 'Kredit' AND s.sales_status = 'Final'";
  params.push(opts.limit);
  const r = await query<SqlSale>(db, `SELECT ${saleColumns}
    FROM db_sales s LEFT JOIN db_company c ON c.id = s.company_id WHERE ${where} ORDER BY s.sales_date DESC, s.id DESC LIMIT ?`, params);
  return r.map(saleRow);
}

type SaleOwner = { memberId: number; nikKeys: readonly string[] };
const CASH_GOODS = "s.ppob = 0 AND LOWER(TRIM(s.payment_type)) IN ('cash', 'tunai')";
const FINAL_POS = "s.pos = 1 AND s.status = 1 AND s.sales_status = 'Final'";

function cashOwnership(member: SaleOwner) {
  const canonical = member.nikKeys.at(-1);
  if (!canonical || canonical === '0') return { sql: 'FALSE', params: [] };
  // The indexable NIK predicate remains on the sale. Check all numeric aliases in the member master only for NIK-only evidence.
  const sameNik = canonical && /^\d+$/.test(canonical)
    ? "TRIM(LEADING '0' FROM TRIM(m.nik_kar)) = ?"
    : 'BINARY TRIM(m.nik_kar) = ?';
  return {
    sql: `BINARY s.nik_kar IN (?) AND (s.customer_id = ? OR (COALESCE(s.customer_id, 0) = 0
      AND EXISTS (SELECT 1 FROM m_anggota m WHERE m.id = ? AND BINARY TRIM(m.nik_kar) IN (?))
      AND NOT EXISTS (SELECT 1 FROM m_anggota m WHERE m.id <> ? AND ${sameNik})))`,
    params: [member.nikKeys, member.memberId, member.memberId, member.nikKeys, member.memberId, canonical],
  };
}

/** List transaction headers first. Verified returns are read for just the bounded set of cash sales. */
export async function readTransactionSales(db: Db, member: SaleOwner, opts: { from?: string; toExclusive?: string; limit: number }): Promise<SaleRow[]> {
  if (member.nikKeys.length === 0) return [];
  const owner = cashOwnership(member);
  const params: unknown[] = [member.nikKeys, ...owner.params];
  let where = `s.nik_kar IN (?) AND (NOT (${CASH_GOODS}) OR (${FINAL_POS} AND ${owner.sql}))`;
  if (opts.from) { where += ' AND s.sales_date >= ?'; params.push(opts.from); }
  if (opts.toExclusive) { where += ' AND s.sales_date < ?'; params.push(opts.toExclusive); }
  const source = await query<SqlSale>(db, `SELECT ${saleColumns}, (${CASH_GOODS}) AS cash_pos
    FROM db_sales s LEFT JOIN db_company c ON c.id = s.company_id WHERE ${where} ORDER BY s.sales_date DESC, s.id DESC LIMIT ?`, [...params, opts.limit]);
  const sales = source.map((row) => Number(row.cash_pos) === 1 ? { ...saleRow(row), cashPos: true } : saleRow(row));
  const cashIds = sales.filter((sale) => sale.cashPos).map((sale) => sale.id);
  if (cashIds.length === 0) return sales;

  const returns = await query<{ sale_id: number; amount: string }>(db, `SELECT r.sales_id AS sale_id, CAST(SUM(CAST(r.grand_total AS DECIMAL(18,2))) AS DECIMAL(24,2)) AS amount
    FROM db_salesreturn r JOIN db_sales s ON s.id = r.sales_id AND s.company_id = r.company_id
    WHERE r.sales_id IN (?) AND ${CASH_GOODS} AND ${FINAL_POS} AND ${owner.sql}
      AND r.return_status = 'Return' AND r.status = 1 AND r.grand_total > 0 GROUP BY r.sales_id`, [cashIds, ...owner.params]);
  const amounts = new Map(returns.map((row) => [Number(row.sale_id), row.amount]));
  return sales.map((sale) => amounts.has(sale.id) ? { ...sale, returnedAmount: amounts.get(sale.id) } : sale);
}

export type CashPosReceipt = { items: { label: string; quantity: number; unitPriceSen: number; totalSen: number }[]; hasMore: boolean };
const RECEIPT_LIMIT = 50;

export async function readCashPosReceipt(db: Db, member: SaleOwner, saleId: number): Promise<CashPosReceipt | null> {
  if (member.nikKeys.length === 0) return null;
  const owner = cashOwnership(member);
  const rows = await query<{ line_id: number | null; item_id: number; item_name: string | null; quantity: number; unit_price: string; total: string }>(db, `
    SELECT si.id AS line_id, si.item_id, i.item_name, si.sales_qty AS quantity,
      ${dec('si.price_per_unit')} AS unit_price, ${dec('si.total_cost')} AS total
    FROM db_sales s
    LEFT JOIN db_salesitems si ON si.sales_id = s.id AND si.company_id = s.company_id
      AND si.status = 1 AND si.sales_status = 'Final' AND si.item_type <> 'PPOB'
    LEFT JOIN db_items i ON i.id = si.item_id AND i.company_id = s.company_id
    WHERE s.id = ? AND s.nik_kar IN (?) AND ${CASH_GOODS} AND ${FINAL_POS} AND ${owner.sql}
    ORDER BY si.id LIMIT ?`, [saleId, member.nikKeys, ...owner.params, RECEIPT_LIMIT + 1]);
  if (rows.length === 0) return null;
  const items = rows.slice(0, RECEIPT_LIMIT).filter((row) => row.line_id !== null).map((row) => ({
    label: row.item_name?.trim() || `Barang #${row.item_id}`,
    quantity: Number(row.quantity), unitPriceSen: senOf(row.unit_price), totalSen: senOf(row.total),
  }));
  return { items, hasMore: rows.length > RECEIPT_LIMIT };
}

export type OrderRow = { id: number; code: string; date: string; amount: string; status: string; paymentStatus: string; ppob: boolean; ppobType: string | null; inProcess: boolean };
/** smartkkisi `orders` of the member (online store and PPOB). Read-only; status words are shown as recorded. */
export async function readOrders(db: Db, nikKeys: string[], limit: number, window?: { from: string; toExclusive: string }): Promise<OrderRow[]> {
  const dates = window ? ' AND created_at >= ? AND created_at < ?' : '';
  const params = window ? [nikKeys, window.from, window.toExclusive, limit] : [nikKeys, limit];
  const r = await query<Record<string, string | null>>(db, `SELECT id, order_code, ${txt('created_at')} AS created, ${dec('order_amount')} AS amount, order_status, payment_status, ppob, ppob_type, in_proses
    FROM orders WHERE nik_kar IN (?)${dates} ORDER BY created_at DESC, id DESC LIMIT ?`, params);
  return r.map((x) => ({ id: Number(x.id), code: x.order_code ?? '', date: x.created ?? '', amount: x.amount ?? '0.00', status: x.order_status ?? '', paymentStatus: x.payment_status ?? '',
    ppob: Number(x.ppob) === 1, ppobType: x.ppob_type, inProcess: Number(x.in_proses) === 1 }));
}

// ---------------------------------------------------------------------------------------------------------------- catalog
export type CatalogItem = { id: number; name: string; sku: string; category: string; unit: string; price: string };
export type CatalogQuery = { companyId: number; q: string; category: string | null; sort: 'name' | 'price-low' | 'price-high'; limit: number; offset: number };
// Same scope as the approved mockup snapshot (db_items via the project's SELECT-only reader): active finished products of one
// store that are not the PPOB balance item. Stock is not read and never promised.
const CATALOG_WHERE = "i.company_id = ? AND i.status = 1 AND i.status_so = 0 AND i.type = 'Produk Jadi' AND i.custom_barcode <> 'SALDOPPOB'";
const ORDER: Record<CatalogQuery['sort'], string> = { name: 'i.item_name, i.id', 'price-low': 'i.sales_price, i.item_name, i.id', 'price-high': 'i.sales_price DESC, i.item_name, i.id' };
const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

export async function readCatalog(db: Db, q: CatalogQuery): Promise<{ items: CatalogItem[]; total: number }> {
  const params: unknown[] = [q.companyId];
  let where = CATALOG_WHERE;
  if (q.q) { where += ' AND (i.item_name LIKE ? OR i.item_code LIKE ?)'; params.push(like(q.q), like(q.q)); }
  if (q.category) { where += " AND COALESCE(c.category_name, 'Tanpa kategori') = ?"; params.push(q.category); }
  const countJoin = q.category ? ' LEFT JOIN db_category c ON c.id = i.category_id' : '';
  const [count] = await query<{ n: string }>(db, `SELECT COUNT(*) AS n FROM db_items i${countJoin} WHERE ${where}`, params);
  const r = await query<Record<string, string | null>>(db, `SELECT i.id, i.item_name, i.item_code, COALESCE(c.category_name, 'Tanpa kategori') AS category, COALESCE(u.unit_name, '') AS unit, ${dec('i.sales_price')} AS price
    FROM db_items i LEFT JOIN db_category c ON c.id = i.category_id LEFT JOIN db_units u ON u.id = i.unit_id
    WHERE ${where} ORDER BY ${ORDER[q.sort]} LIMIT ? OFFSET ?`, [...params, q.limit, q.offset]);
  return { total: Number(count?.n ?? 0), items: r.map((x) => ({ id: Number(x.id), name: (x.item_name ?? '').trim(), sku: x.item_code ?? '', category: x.category ?? 'Tanpa kategori', unit: x.unit ?? '', price: x.price ?? '0.00' })) };
}

export async function readCatalogCategories(db: Db, companyId: number): Promise<string[]> {
  const r = await query<{ category: string }>(db, `SELECT DISTINCT COALESCE(c.category_name, 'Tanpa kategori') AS category FROM db_items i LEFT JOIN db_category c ON c.id = i.category_id
    WHERE ${CATALOG_WHERE} ORDER BY 1 LIMIT 200`, [companyId]);
  return r.map((x) => x.category);
}

/** Current prices of specific catalog items (checkout never trusts prices sent by the browser). */
export async function readCatalogItems(db: Db, companyId: number, ids: number[]): Promise<CatalogItem[]> {
  if (ids.length === 0) return [];
  const r = await query<Record<string, string | null>>(db, `SELECT i.id, i.item_name, i.item_code, COALESCE(c.category_name, 'Tanpa kategori') AS category, COALESCE(u.unit_name, '') AS unit, ${dec('i.sales_price')} AS price
    FROM db_items i LEFT JOIN db_category c ON c.id = i.category_id LEFT JOIN db_units u ON u.id = i.unit_id WHERE ${CATALOG_WHERE} AND i.id IN (?) LIMIT ?`, [companyId, ids, ids.length]);
  return r.map((x) => ({ id: Number(x.id), name: (x.item_name ?? '').trim(), sku: x.item_code ?? '', category: x.category ?? '', unit: x.unit ?? '', price: x.price ?? '0.00' }));
}
