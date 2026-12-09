import { Prisma } from '@prisma/client';
import { PurchaseCommandError } from '@koperasi/application/purchase/commands';
import { toMinorUnits } from '@koperasi/domain/money';
import { fromMinorUnits } from '@koperasi/domain/money/rupiah';
import type { PurchaseStatus, SavePurchase, calculatePurchase } from '@koperasi/domain/purchase';

export type Db = Prisma.TransactionClient;
type Money = Prisma.Decimal;
export type Totals = ReturnType<typeof calculatePurchase>;
export type Header = {
  id: number; company_id: number; supplier_id: number; purchase_code: string;
  purchase_date: string; purchase_status: PurchaseStatus; jenis_pembelian: string;
  grand_total: Money; paid_amount: Money; version: bigint | null; state: string | null;
  last_event_id: bigint | null; return_bit: string; tot_discount_to_all_amt: Money; other_charges_amt: Money; round_off: Money;
};
export type Item = {
  id: number; custom_barcode: string; stock: number; status_so: number; unit_perpack: number;
  tax_id: number; tax_type: string; expire_date: string | null; purchase_price: Money; price: Money;
  sales_price: Money; sales_price_pack: Money; profit_margin: Money; expire: number;
};
export type SourceLine = {
  id: number; item_id: number; purchase_qty: number; purchase_status: string; company_id: number;
  price_per_unit: Money; purchase_price: Money | null; discount_amt: Money | null; tax_amt: Money | null; total_cost: Money | null;
  unit_perpack: number; tax_id: number | null; tax_type: string | null; expiry_date: string | null;
};

export function reject(code: string, field?: string): never { throw new PurchaseCommandError(code, field); }
export const money = (value: Money) => toMinorUnits(value.toFixed(2));
// Match the POS command ceiling. At this magnitude the legacy DOUBLE columns
// preserve cent precision, and legacy return-line DECIMAL(11,0) has headroom.
const DATABASE_MONEY_LIMIT_SEN = 999_999_999_900;
export const dbc = (value: number) => {
  if (!Number.isSafeInteger(value) || Math.abs(value) > DATABASE_MONEY_LIMIT_SEN) reject('MONEY_OVERFLOW');
  return fromMinorUnits(value, 2);
};
const discountType = (kind: 'fixed' | 'percent') => kind === 'fixed' ? 'in_fixed' : 'in_percentage';
// Paid also covers a document whose returns brought its total below the amount already paid (a supplier credit).
const paymentStatus = (paid: number, total: number) => paid >= total ? 'Paid' : paid === 0 ? 'Unpaid' : 'Partial';

export async function lastId(tx: Db): Promise<number> {
  const [result] = await tx.$queryRaw<{ id: bigint }[]>`SELECT LAST_INSERT_ID() AS id`;
  const id = Number(result?.id);
  if (!Number.isSafeInteger(id) || id <= 0) reject('PURCHASE_UNAVAILABLE');
  return id;
}

export function periodDate(date: string, today: string, field: string) {
  if (date < '2025-01-01' || date > today) reject('INVALID_INPUT', field);
}

/**
 * D-06: a stock movement dated before today must not land in a period that an approved stock opname has already
 * counted for the same product, because the physical count would then include the goods twice. Same-day entries are
 * treated as arriving after the count; only backdated movements are checked.
 */
export async function assertOpenPeriod(tx: Db, company: number, itemIds: number[], date: string, today: string, field: string) {
  if (date >= today || !itemIds.length) return;
  const counted = await tx.$queryRaw<{ item_id: number }[]>(Prisma.sql`SELECT d.item_id FROM db_inventory_so s
    JOIN db_inventory_so_dtl d ON d.so_id=s.id
    WHERE s.company_id=${company} AND s.doc_status=1 AND s.doc_date_end>=${date} AND d.item_id IN (${Prisma.join(itemIds)}) LIMIT 1`);
  if (counted.length) reject('CLOSED_PERIOD', field);
}

export async function lockItems(tx: Db, company: number, ids: number[]): Promise<Map<number, Item>> {
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<Item[]>(Prisma.sql`SELECT id, custom_barcode, stock, status_so, unit_perpack,
      tax_id, tax_type, DATE_FORMAT(expire_date,'%Y-%m-%d') AS expire_date, CAST(purchase_price AS DECIMAL(18,2)) AS purchase_price,
      CAST(price AS DECIMAL(18,2)) AS price, CAST(sales_price AS DECIMAL(18,2)) AS sales_price,
      CAST(sales_price_pack AS DECIMAL(18,2)) AS sales_price_pack, CAST(profit_margin AS DECIMAL(18,2)) AS profit_margin, expire
    FROM db_items WHERE company_id=${company} AND id IN (${Prisma.join(ids)}) AND status=1
      AND type='Produk Jadi' AND custom_barcode<>'SALDOPPOB' ORDER BY id FOR UPDATE`);
  if (rows.length !== ids.length) reject('ITEM_UNAVAILABLE');
  if (rows.some((item) => item.status_so !== 0)) reject('ITEM_LOCKED');
  return new Map(rows.map((item) => [item.id, item]));
}

export function sourceLines(tx: Db, purchaseId: number) {
  return tx.$queryRaw<SourceLine[]>`SELECT id,item_id,purchase_qty,purchase_status,company_id,
    CAST(price_per_unit AS DECIMAL(18,2)) AS price_per_unit, CAST(purchase_price AS DECIMAL(18,2)) AS purchase_price,
    CAST(discount_amt AS DECIMAL(18,2)) AS discount_amt, CAST(tax_amt AS DECIMAL(18,2)) AS tax_amt,
    CAST(total_cost AS DECIMAL(18,2)) AS total_cost,unit_perpack,tax_id,tax_type,DATE_FORMAT(expire_date,'%Y-%m-%d') AS expiry_date
    FROM db_purchaseitems WHERE purchase_id=${purchaseId} ORDER BY id LIMIT 201 FOR UPDATE`;
}

export async function activeTaxRates(tx: Db, input: SavePurchase): Promise<ReadonlyMap<number, number>> {
  const taxIds = [...new Set([...input.lines.map((line) => line.taxId), ...(input.headerCharges.taxId ? [input.headerCharges.taxId] : [])])].sort((a, b) => a - b);
  const rates = await tx.$queryRaw<{ id: number; rate: Money }[]>(Prisma.sql`SELECT id,CAST(tax AS DECIMAL(18,2)) AS rate
    FROM db_tax WHERE id IN (${Prisma.join(taxIds)}) AND status=1 ORDER BY id LOCK IN SHARE MODE`);
  if (rates.length !== taxIds.length) reject('INVALID_INPUT', 'taxId');
  return new Map(rates.map((row) => [row.id, money(row.rate)]));
}

export async function writeHeader(tx: Db, ctx: { companyId: number; username: string; today: string },
  input: SavePurchase, totals: Totals, code: string, paid: number, id?: number): Promise<number> {
  const fields = Prisma.sql`reference_no=${input.referenceNo}, purchase_date=${input.purchaseDate}, purchase_status=${input.status},
    supplier_id=${input.supplierId}, other_charges_input=${input.headerCharges.amount}, other_charges_tax_id=${input.headerCharges.taxId ?? 0},
    other_charges_amt=${dbc(totals.headerChargeSen + totals.headerTaxSen)}, discount_to_all_input=${input.headerDiscount.value},
    discount_to_all_type=${discountType(input.headerDiscount.kind)}, tot_discount_to_all_amt=${dbc(totals.headerDiscountSen)},
    subtotal=${dbc(totals.subtotalSen)}, round_off=${dbc(-totals.roundingSen)}, grand_total=${dbc(totals.totalSen)},
    purchase_note=${input.note}, term_of_payment=${input.dueDate}, jenis_pembelian=${input.kind},
    payment_type=${input.terms}, other_charges_input_type='in_fixed', faktur_pajak=${Number(input.supplierTaxInvoice)},
    paid_amount=${dbc(paid)},payment_status=${paymentStatus(paid, totals.totalSen)}`;
  if (id !== undefined) {
    const result = await tx.$executeRaw(Prisma.sql`UPDATE db_purchase SET ${fields} WHERE id=${id} AND company_id=${ctx.companyId}`);
    if (result > 1) reject('PURCHASE_UNAVAILABLE');
    await tx.$executeRaw`DELETE FROM db_purchaseitems WHERE purchase_id=${id} AND company_id=${ctx.companyId}`;
    return id;
  }
  await tx.$executeRaw(Prisma.sql`INSERT INTO db_purchase SET ${fields},purchase_code=${code},created_date=${ctx.today},
    created_by=${ctx.username},system_ip='',system_name='Next.js Pembelian',status=1,warehouse_id=0,return_bit='0',company_id=${ctx.companyId}`);
  return lastId(tx);
}

export async function writeLines(tx: Db, id: number, company: number, input: SavePurchase, totals: Totals,
  items: ReadonlyMap<number, Item>, rates: ReadonlyMap<number, number>): Promise<void> {
  const byId = new Map(input.lines.map((line) => [line.clientLineId, line]));
  const values = totals.lines.map((computed) => {
    const line = byId.get(computed.clientLineId)!;
    const item = items.get(computed.itemId)!;
    const rate = rates.get(line.taxId)!;
    const unitTax = line.taxType === 'Exclusive' ? Number((BigInt(computed.unitPriceSen) * BigInt(rate) + BigInt(5000)) / BigInt(10000)) : 0;
    const unitCost = computed.unitPriceSen + unitTax;
    const packCost = computed.unitPriceSen * computed.unitsPerPack;
    if (!Number.isSafeInteger(unitCost) || !Number.isSafeInteger(packCost)) reject('MONEY_OVERFLOW');
    return Prisma.sql`(${id},${input.status},${computed.itemId},${computed.quantity},${dbc(computed.unitPriceSen)},${line.expiryDate},
      ${line.taxId},${dbc(computed.taxSen)},${dbc(rate)},${line.taxType},${line.discount.kind === 'percent' ? line.discount.value : '0.00'},
      ${dbc(computed.discountSen)},${dbc(computed.grossSen)},${dbc(computed.totalSen)},1,
      ${item.profit_margin.toFixed(2)},${line.sellingPriceUpdate ? dbc(toMinorUnits(line.sellingPriceUpdate.unitPrice)) : item.sales_price.toFixed(2)},${company},${item.sales_price_pack.toFixed(2)},
      ${computed.unitsPerPack},${dbc(packCost)},${discountType(line.discount.kind)},'in_percentage',${dbc(unitCost)})`;
  });
  const rows = await tx.$executeRaw(Prisma.sql`INSERT INTO db_purchaseitems
    (purchase_id,purchase_status,item_id,purchase_qty,price_per_unit,expire_date,tax_id,tax_amt,tax_per,tax_type,unit_discount_per,
      discount_amt,unit_total_cost,total_cost,status,profit_margin_per,unit_sales_price,company_id,sales_price_pack,unit_perpack,price_pack,discount_type,tax_type_input,purchase_price)
    VALUES ${Prisma.join(values)}`);
  if (rows !== values.length) reject('PURCHASE_UNAVAILABLE');
}

export async function postStock(tx: Db, company: number, items: ReadonlyMap<number, Item>, deltas: { itemId: number; delta: number }[]) {
  const changes = deltas.filter((entry) => entry.delta !== 0).map(({ itemId, delta }) => {
    const item = items.get(itemId)!;
    const after = item.stock + delta;
    if (!Number.isSafeInteger(after) || after > 2_147_483_647) reject('QUANTITY_OVERFLOW');
    // Only a reversal is bounded by available stock. A receipt into a balance that legacy writers already
    // drove negative still posts: it improves the balance even when the result stays below zero.
    if (delta < 0 && after < 0) reject('INSUFFICIENT_REVERSAL_STOCK');
    return { itemId, barcode: item.custom_barcode, before: item.stock, delta, after };
  });
  if (!changes.length) return [];
  const stock = Prisma.sql`CASE id ${Prisma.join(changes.map((entry) => Prisma.sql`WHEN ${entry.itemId} THEN ${entry.after}`), ' ')} END`;
  const changedIds = changes.map((entry) => entry.itemId);
  const productIds = Prisma.join(changedIds);
  // The commercial record is already written inside the transaction. Validate
  // the resulting source total in one batch before updating the cache. Keep
  // the deployed header/date predicates, including its item-ID-only scope.
  const source = await tx.$queryRaw<{ item_id: number; expected: Prisma.Decimal }[]>(Prisma.sql`
    SELECT item_id, SUM(delta) AS expected FROM (
      SELECT item_id, SUM(qty) AS delta
      FROM db_stockentry WHERE item_id IN (${productIds}) AND status=1 GROUP BY item_id
      UNION ALL
      SELECT d.item_id, SUM(d.purchase_qty)
      FROM db_purchaseitems d JOIN db_purchase h ON h.id=d.purchase_id
      WHERE d.item_id IN (${productIds}) AND h.purchase_status='Received' AND h.purchase_date>='2025-01-01' GROUP BY d.item_id
      UNION ALL
      SELECT d.item_id, SUM(d.return_qty)
      FROM db_salesitemsreturn d JOIN db_salesreturn h ON h.id=d.return_id
      WHERE d.item_id IN (${productIds}) AND h.return_date>='2025-01-01' GROUP BY d.item_id
      UNION ALL
      SELECT d.item_id, -SUM(d.return_qty)
      FROM db_purchaseitemsreturn d JOIN db_purchasereturn h ON h.id=d.return_id
      WHERE d.item_id IN (${productIds}) AND h.return_date>='2025-01-01' GROUP BY d.item_id
      UNION ALL
      SELECT d.item_id, -SUM(d.sales_qty)
      FROM db_salesitems d JOIN db_sales h ON h.id=d.sales_id
      WHERE d.item_id IN (${productIds}) AND h.sales_status='Final' AND h.sales_date>='2025-01-01' GROUP BY d.item_id
    ) movements GROUP BY item_id`);
  const expected = new Map(source.map((row) => [row.item_id, Number(row.expected)]));
  if (changes.some((entry) => (expected.get(entry.itemId) ?? 0) !== entry.after)) reject('HISTORICAL_RECONCILIATION_REQUIRED');
  const changed = await tx.$executeRaw(Prisma.sql`UPDATE db_items SET stock=${stock}
    WHERE company_id=${company} AND status_so=0 AND id IN (${Prisma.join(changedIds)})`);
  if (changed !== changes.length) reject('ITEM_LOCKED');

  const barcodes = changes.filter((entry) => entry.barcode !== '').map((entry) => entry.barcode);
  if (barcodes.length) {
    // MariaDB evaluates the mapping through its own collation. A duplicated lookup
    // that points to one projection from two product IDs is also ambiguous.
    const matches = await tx.$queryRaw<{ productId: bigint; itemId: number; owners: bigint }[]>(Prisma.sql`SELECT p.id AS productId,i.id AS itemId,
      (SELECT COUNT(*) FROM db_items owner WHERE owner.company_id=p.user_id
        AND CONVERT(owner.custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci=p.code) AS owners
      FROM products p JOIN db_items i ON i.company_id=p.user_id AND CONVERT(i.custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci=p.code
      WHERE p.user_id=${company} AND i.id IN (${Prisma.join(changedIds)}) AND i.custom_barcode<>'' ORDER BY p.id FOR UPDATE`);
    if (matches.some((match) => Number(match.owners) !== 1) || new Set(matches.map((entry) => entry.itemId)).size !== matches.length ||
        new Set(matches.map((entry) => entry.productId)).size !== matches.length) reject('AMBIGUOUS_MAPPING');
    if (matches.length) {
      const projection = Prisma.sql`CASE id ${Prisma.join(matches.map((match) => Prisma.sql`WHEN ${match.productId} THEN ${changes.find((entry) => entry.itemId === match.itemId)!.after}`), ' ')} END`;
      await tx.$executeRaw(Prisma.sql`UPDATE products SET current_stock=${projection} WHERE user_id=${company}
        AND id IN (${Prisma.join(matches.map((entry) => entry.productId))})`);
    }
  }
  return changes;
}

export async function recordPayment(tx: Db, ctx: { companyId: number; username: string; today: string },
  header: { id: number; supplierId: number; total: number; paid: number },
  payment: { amountSen: number; method: string; date: string; note: string }) {
  periodDate(payment.date, ctx.today, 'payment.date');
  const totalPaid = header.paid + payment.amountSen;
  if (payment.amountSen <= 0 || totalPaid > header.total || !Number.isSafeInteger(totalPaid)) reject('INVALID_PAYMENT', 'payment.amount');
  const method = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM db_paymenttypes WHERE status=1 AND payment_type=${payment.method} LIMIT 2`;
  if (method.length !== 1) reject('INVALID_PAYMENT', 'payment.method');
  await tx.$executeRaw`INSERT INTO db_purchasepayments
    (purchase_id,payment_date,payment_type,payment,payment_note,created_date,created_by,system_ip,system_name,status,company_id)
    VALUES (${header.id},${payment.date},${payment.method},${dbc(payment.amountSen)},${payment.note},${ctx.today},${ctx.username},'','Next.js Pembelian',1,${ctx.companyId})`;
  const id = await lastId(tx);
  await tx.$executeRaw`INSERT INTO db_supplier_payments
    (supplier_id,purchasepayment_id,payment_date,payment_type,payment,payment_note,system_ip,system_name,created_date,created_by,status,company_id)
    VALUES (${header.supplierId},${id},${payment.date},${payment.method},${dbc(payment.amountSen)},${payment.note},'','Next.js Pembelian',${ctx.today},${ctx.username},1,${ctx.companyId})`;
  await updateBalance(tx, ctx.companyId, header.id, header.total, totalPaid);
  return id;
}

export async function updateBalance(tx: Db, company: number, id: number, total: number, paid: number) {
  await tx.$executeRaw`UPDATE db_purchase SET grand_total=${dbc(total)},paid_amount=${dbc(paid)},payment_status=${paymentStatus(paid, total)}
    WHERE id=${id} AND company_id=${company}`;
}

export async function supplierBalance(tx: Db, company: number, supplierId: number) {
  await tx.$executeRaw`UPDATE db_suppliers s SET purchase_due=(
    SELECT COALESCE(SUM(CAST(h.grand_total AS DECIMAL(18,2))-CAST(h.paid_amount AS DECIMAL(18,2))),0)
    FROM db_purchase h WHERE h.company_id=${company} AND h.supplier_id=${supplierId} AND h.purchase_status='Received')
    WHERE s.id=${supplierId} AND s.company_id=${company}`;
}
