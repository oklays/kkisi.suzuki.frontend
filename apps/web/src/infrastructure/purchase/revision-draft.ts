import { Prisma } from '@prisma/client';
import { parseSavePurchase, type SavePurchase } from '@koperasi/domain/purchase';
import { prisma } from '../db/prisma.ts';

export type RevisionDraft = {
  code: string;
  supplier: string;
  input: Omit<SavePurchase, 'commandKey' | 'initialPayment'>;
  labels: Record<string, string>;
};

export async function readRevisionDraft(company: number, id: number): Promise<RevisionDraft | null> {
  return prisma.$transaction(async (tx) => {
    const [header] = await tx.$queryRaw<{
      code: string; supplier: string; supplierId: number; referenceNo: string;
      date: string; dueDate: string | null; status: string; terms: string;
      note: string; taxInvoice: number; version: bigint;
    }[]>`SELECT p.purchase_code AS code,s.supplier_name AS supplier,p.supplier_id AS supplierId,p.reference_no AS referenceNo,
      DATE_FORMAT(p.purchase_date,'%Y-%m-%d') AS date,DATE_FORMAT(p.term_of_payment,'%Y-%m-%d') AS dueDate,
      p.purchase_status AS status,p.payment_type AS terms,p.purchase_note AS note,p.faktur_pajak AS taxInvoice,m.version
      FROM db_purchase p JOIN nx_purchase_document m ON m.purchase_id=p.id AND m.company_id=p.company_id
      JOIN db_suppliers s ON s.id=p.supplier_id AND s.company_id=p.company_id AND s.status=1
      WHERE p.company_id=${company} AND p.id=${id} AND p.jenis_pembelian='Reguler' AND m.state<>'reversed'
        AND p.paid_amount=0 AND p.return_bit IN ('','0') AND p.tot_discount_to_all_amt=0 AND p.other_charges_amt=0`;
    if (!header) return null;
    const lines = await tx.$queryRaw<{
      id: number; label: string | null; itemId: number; quantity: number; purchaseStatus: string; unitsPerPack: number;
      unitPrice: Prisma.Decimal; taxId: number | null; taxType: string | null; expiryDate: string | null;
      taxSen: Prisma.Decimal | null; discountSen: Prisma.Decimal | null; companyId: number;
    }[]>`SELECT d.id,i.item_name AS label,d.item_id AS itemId,d.purchase_qty AS quantity,d.purchase_status AS purchaseStatus,
      d.unit_perpack AS unitsPerPack,CAST(d.price_per_unit AS DECIMAL(18,2)) AS unitPrice,d.tax_id AS taxId,d.tax_type AS taxType,
      DATE_FORMAT(d.expire_date,'%Y-%m-%d') AS expiryDate,CAST(d.tax_amt AS DECIMAL(18,2)) AS taxSen,
      CAST(d.discount_amt AS DECIMAL(18,2)) AS discountSen,d.company_id AS companyId FROM db_purchaseitems d
      LEFT JOIN db_items i ON i.id=d.item_id AND i.company_id=${company} AND i.status=1 WHERE d.purchase_id=${id} ORDER BY d.id LIMIT 201`;
    if (!lines.length || lines.length > 200 || lines.some((line) => line.companyId !== company || !line.label ||
      line.purchaseStatus !== header.status || !line.discountSen?.isZero() || !line.taxSen?.isZero())) return null;
    const labels = Object.fromEntries(lines.map((line) => [String(line.id), line.label ?? '']));
    const input = parseSavePurchase({
      commandKey: 'draft-preview-placeholder', expectedVersion: Number(header.version), supplierId: header.supplierId,
      referenceNo: header.referenceNo, status: header.status, terms: header.terms, note: header.note,
      purchaseDate: header.date, dueDate: header.dueDate, kind: 'Reguler', supplierTaxInvoice: header.taxInvoice === 1,
      headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null },
      lines: lines.map((line) => ({ clientLineId: String(line.id), itemId: line.itemId, quantity: line.quantity,
        unitsPerPack: line.unitsPerPack, unitPrice: line.unitPrice.toFixed(2), discount: { kind: 'fixed', value: '0.00' },
        taxId: line.taxId, taxType: line.taxType, expiryDate: line.expiryDate })),
    });
    const { commandKey: _key, ...fields } = input;
    void _key;
    return { code: header.code, supplier: header.supplier, input: fields, labels };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 4000, timeout: 6000 });
}
