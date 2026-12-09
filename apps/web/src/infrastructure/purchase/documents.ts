import { PDFDocument, StandardFonts } from 'pdf-lib';
import { formatRupiahDocument, rupiahFromSen } from '@koperasi/domain/money/rupiah';
import { parsePurchaseId } from '@koperasi/domain/purchase/history';
import type { PurchaseDetail, PurchaseLine } from '@koperasi/application/purchase/history';
import { guard, json, type AuthServices } from '../auth/http.ts';
import { prisma } from '../db/prisma.ts';
import { PrismaPurchaseReadRepository } from '../repositories/prisma-purchase-read.repository.ts';
import { purchaseModuleEnabled } from '../../features/purchase/flags.ts';

const variants = { invoice: 'Faktur pembelian', rr: 'Laporan penerimaan barang', 'surat-jalan': 'Surat jalan pembelian' } as const;
type Variant = keyof typeof variants;

const labelMoney = (sen: number | null) => sen === null ? '-' : formatRupiahDocument(rupiahFromSen(sen));
const printable = (text: string) => text.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/[^\u0020-\u007e\u00a0-\u00ff]/gu, '?');
const maxRows = 500;

export async function renderPurchaseDocument(detail: PurchaseDetail, lines: PurchaseLine[], branch: string, variant: Variant) {
  const doc = await PDFDocument.create();
  doc.setTitle(variants[variant]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([595, 842]);
  let y = 800;
  function text(value: string, x = 36, size = 10, weight = font) {
    page.drawText(printable(value), { x, y, size, font: weight, maxWidth: 559 - x });
  }
  const p = detail.purchase;
  const priceColumns = variant !== 'surat-jalan';
  function heading() {
    text(variants[variant], 36, 18, bold); y -= 24;
    text(`${p.code || '#' + p.id}   |   ${p.date ?? 'Tanggal tidak tersedia'}   |   ${p.status || '-'}`); y -= 20;
    text(branch.slice(0, 100)); y -= 15;
    text(`Supplier: ${p.supplierName ?? 'Tidak tersedia'}`); y -= 15;
    text(`Referensi: ${p.reference || '-'}`); y -= 24;
    text('Produk', 36, 10, bold);
    text('Qty dasar', 340, 10, bold);
    if (priceColumns) {
      text('Harga', 403, 10, bold);
      text('Nilai tersimpan', 482, 10, bold);
    }
    y -= 17;
  }
  heading();
  for (const line of lines) {
    if (y < 83) {
      page = doc.addPage([595, 842]); y = 800; heading();
    }
    const name = printable(line.productName ?? `Produk #${line.productId} tidak tersedia`);
    const chunks: string[] = [];
    let current = '';
    for (const char of name) {
      if (font.widthOfTextAtSize(current + char, 9) > 292) { chunks.push(current); current = ''; }
      current += char;
    }
    chunks.push(current);
    text(String(line.quantity ?? '-'), 340, 9);
    if (priceColumns) {
      text(labelMoney(line.unitPriceSen), 395, 8);
      text(labelMoney(line.totalSen), 480, 8);
    }
    for (const chunk of chunks) { text(chunk, 36, 9); y -= 13; }
    y -= 4;
  }
  if (y < 155) { page = doc.addPage([595, 842]); y = 800; }
  y -= 10;
  if (priceColumns) {
    text(`Total tersimpan: ${labelMoney(p.grandTotalSen)}`, 36, 12, bold);
    y -= 18;
    text(`Subtotal: ${labelMoney(p.subtotalSen)}   |   Diskon: ${labelMoney(p.discountSen)}   |   Biaya lain: ${labelMoney(p.chargesSen)}`, 36, 9);
    y -= 18;
  }
  if (detail.warnings.length) { text('Data historis perlu diperiksa. Buka rincian pembelian untuk melihat catatan.', 36, 9); y -= 18; }
  if (variant !== 'invoice') { y -= 20; text('Petugas toko ____________________', 36); text('Penerima ____________________', 305); }
  doc.getPages().forEach((sheet, index) => sheet.drawText(`Halaman ${index + 1}/${doc.getPageCount()}`, { x: 36, y: 28, font, size: 9 }));
  return doc.save();
}

export async function handlePurchaseDocument(services: AuthServices, request: Request, rawId: string) {
  if (!purchaseModuleEnabled()) return json(404, { error: 'NOT_FOUND' });
  const auth = await guard(services, request, { permission: 'purchase_view' });
  if (!auth.ok) return auth.response;
  const params = new URL(request.url).searchParams;
  const selected = params.get('variant') ?? 'invoice';
  if (!Object.hasOwn(variants, selected) || params.getAll('variant').length > 1 || [...params.keys()].some((key) => key !== 'variant')) {
    return json(400, { error: 'INVALID_INPUT' });
  }
  let id: number;
  try { id = parsePurchaseId(rawId); } catch { return json(400, { error: 'INVALID_INPUT' }); }
  const { companyId } = auth.ctx;
  try {
    const [receipt, branch] = await Promise.all([
      prisma.$transaction(async (tx) => {
        const repository = new PrismaPurchaseReadRepository(tx);
        const detail = await repository.find(companyId, id, { page: 1, pageSize: 100 });
        if (!detail) return null;
        if (detail.linePagination.total > maxRows) return { detail, lines: null };
        const lines = [...detail.lines];
        for (let page = 2; lines.length < detail.linePagination.total && page <= 5; page++) {
          const additional = await repository.find(companyId, id, { page, pageSize: 100 });
          lines.push(...additional?.lines ?? []);
        }
        return { detail, lines };
      }, { isolationLevel: 'RepeatableRead', timeout: 7000 }),
      services.deps.companies.findActive(companyId),
    ]);
    if (!receipt || !branch) return json(404, { error: 'NOT_FOUND' });
    if (!receipt.lines) return json(422, { error: 'DOCUMENT_TOO_LARGE' });
    const pdf = await renderPurchaseDocument(receipt.detail, receipt.lines, branch.name, selected as Variant);
    return new Response(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
      'Content-Disposition': `inline; filename="pembelian-${id}-${selected}.pdf"`, 'X-Content-Type-Options': 'nosniff' } });
  } catch {
    services.deps.log('purchase_pdf_unavailable', { companyId });
    return json(503, { error: 'PURCHASE_UNAVAILABLE' });
  }
}
