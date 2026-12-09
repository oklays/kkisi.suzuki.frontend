import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { renderPurchaseDocument } from '../src/infrastructure/purchase/documents.ts';

test('purchase documents render a document heading and paginate long or unknown product names', async () => {
  const detail = { purchase: { id: 1, code: 'SYNTHETIC-1', status: 'Received', date: '2026-12-09',
    supplierName: null, reference: '', grandTotalSen: 20000, subtotalSen: 20000, discountSen: 0, chargesSen: 0 },
    warnings: ['PRODUCTS_UNAVAILABLE'] };
  const lines = Array.from({ length: 65 }, (_, index) => ({ productId: index + 1,
    productName: index % 2 ? 'Produk yang panjang dengan SKU berbeda '.repeat(4) : null, quantity: 2,
    totalSen: 10000, unitPriceSen: 5000 }));
  for (const [variant, title] of [['invoice', 'Faktur pembelian'], ['rr', 'Laporan penerimaan barang'], ['surat-jalan', 'Surat jalan pembelian']]) {
    const pdf = await PDFDocument.load(await renderPurchaseDocument(detail, lines, 'Cabang sintetis', variant));
    assert.equal(pdf.getTitle(), title);
    assert.ok(pdf.getPageCount() > 1);
  }
});
