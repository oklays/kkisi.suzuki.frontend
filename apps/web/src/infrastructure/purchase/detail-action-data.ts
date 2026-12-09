import { Prisma } from '@prisma/client';
import { toMinorUnits } from '@koperasi/domain/money';
import { allocatePurchaseTotal, purchaseReturnValueSen } from '@koperasi/domain/purchase';
import type { PurchaseReturnOption } from '../../components/purchase/detail-action-model.ts';
import { prisma } from '../db/prisma.ts';

type SourceLine = {
  id: number;
  item_id: number;
  item_name: string | null;
  item_code: string | null;
  purchase_qty: number;
  unit_price: Prisma.Decimal;
  total_cost: Prisma.Decimal | null;
  discount: Prisma.Decimal | null;
  tax: Prisma.Decimal | null;
};

export async function purchasePaymentMethods(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ payment_type: string }[]>`SELECT MIN(payment_type) AS payment_type
    FROM db_paymenttypes WHERE status=1 AND CHAR_LENGTH(TRIM(payment_type)) BETWEEN 1 AND 50
    GROUP BY payment_type HAVING COUNT(*)=1 ORDER BY payment_type LIMIT 100`;
  return [...new Set(rows.map(({ payment_type }) => payment_type.trim()))];
}

const sen = (value: Prisma.Decimal): number => toMinorUnits(value.toFixed(2));

export async function purchaseReversalChoices(
  companyId: number,
  purchaseId: number,
  version: number,
  documentTotalSen: number,
): Promise<{ lines: PurchaseReturnOption[]; canCancel: boolean } | null> {
  const [documents, sources, returns] = await prisma.$transaction([
    prisma.$queryRaw<{ return_bit: string; return_count: bigint; event_count: bigint; returned_sen: Prisma.Decimal | null }[]>`SELECT h.return_bit,
      (SELECT COUNT(*) FROM db_purchasereturn r WHERE r.purchase_id=h.id) AS return_count,
      (SELECT COUNT(*) FROM nx_purchase_event e WHERE e.company_id=h.company_id AND e.purchase_id=h.id
        AND e.version<=m.version AND e.operation='return') AS event_count,
      (SELECT SUM(CAST(JSON_VALUE(e.snapshot_json,'$.returnTotalSen') AS DECIMAL(20,0))) FROM nx_purchase_event e
        WHERE e.company_id=h.company_id AND e.purchase_id=h.id AND e.version<=m.version AND e.operation='return') AS returned_sen
      FROM db_purchase h JOIN nx_purchase_document m ON m.company_id=h.company_id AND m.purchase_id=h.id
      WHERE h.company_id=${companyId} AND h.id=${purchaseId} AND m.version=${version} AND m.state='posted'`,
    prisma.$queryRaw<SourceLine[]>`SELECT l.id,l.item_id,i.item_name,i.item_code,l.purchase_qty,
      CAST(l.price_per_unit AS DECIMAL(18,2)) AS unit_price, CAST(l.total_cost AS DECIMAL(18,2)) AS total_cost,
      CAST(l.discount_amt AS DECIMAL(18,2)) AS discount, CAST(l.tax_amt AS DECIMAL(18,2)) AS tax
      FROM db_purchaseitems l LEFT JOIN db_items i ON i.id=l.item_id AND i.company_id=l.company_id
      WHERE l.company_id=${companyId} AND l.purchase_id=${purchaseId} AND l.purchase_status='Received'
      AND l.status=1 AND l.purchase_qty>0 AND l.unit_perpack>0 AND l.purchase_price IS NOT NULL
      ORDER BY l.id LIMIT 201`,
    prisma.$queryRaw<{ line_id: number | bigint; quantity: Prisma.Decimal }[]>`SELECT j.line_id, SUM(j.quantity) AS quantity
      FROM nx_purchase_event e CROSS JOIN JSON_TABLE(e.snapshot_json, '$.returnLines[*]'
        COLUMNS (line_id INT PATH '$.lineId' ERROR ON EMPTY ERROR ON ERROR,
          quantity INT PATH '$.quantity' ERROR ON EMPTY ERROR ON ERROR)) j
      WHERE e.company_id=${companyId} AND e.purchase_id=${purchaseId} AND e.version<=${version} AND e.operation='return'
      GROUP BY j.line_id ORDER BY j.line_id LIMIT 201`,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const [document] = documents;
  if (!document || document.return_count !== document.event_count ||
    (document.return_bit !== '0') !== (Number(document.return_count) > 0) ||
    !sources.length || sources.length > 200 || returns.length > 200 || sources.some((source) => !source.total_cost)) return null;

  // Same rule as the command: every line owns a share of the original total (current net total plus returns), and
  // each return takes a cumulative slice of that share, so this preview equals what the server will post.
  const returnedSen = document.returned_sen === null ? 0 : Number(document.returned_sen);
  const originalSen = documentTotalSen + returnedSen;
  if (!Number.isSafeInteger(originalSen) || originalSen < 0) return null;
  let shares: number[];
  try { shares = allocatePurchaseTotal(originalSen, sources.map((source) => ({ totalSen: sen(source.total_cost!), quantity: source.purchase_qty }))); }
  catch { return null; }
  const returnedByLine = new Map(returns.map((row) => [Number(row.line_id), Number(row.quantity)]));
  const lines: PurchaseReturnOption[] = [];
  let remainingTotalSen = 0;
  for (const [index, source] of sources.entries()) {
    const returned = returnedByLine.get(source.id) ?? 0;
    returnedByLine.delete(source.id);
    if (!Number.isSafeInteger(returned) || returned < 0 || returned > source.purchase_qty) return null;
    const remaining = source.purchase_qty - returned;
    if (remaining > 0) remainingTotalSen += purchaseReturnValueSen(shares[index], source.purchase_qty, returned, remaining);
    lines.push({
      id: source.id,
      name: source.item_name?.trim() || `Produk #${source.item_id}`,
      code: source.item_code?.trim() || null,
      purchased: source.purchase_qty,
      returned,
      remaining,
      unitPriceSen: sen(source.unit_price),
      shareSen: shares[index],
    });
  }
  if (returnedByLine.size || remainingTotalSen !== documentTotalSen) return null;
  return { lines, canCancel: remainingTotalSen > 0 || lines.some((line) => line.remaining > 0) };
}
