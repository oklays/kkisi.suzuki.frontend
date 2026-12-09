import { PurchaseMessage } from '@/components/purchase/PurchaseDisplay';

export default function PurchaseNotFound() {
  return <PurchaseMessage title="Dokumen pembelian tidak ditemukan" text="Periksa nomor dokumen dan cabang aktif." href="/purchase" linkText="Kembali ke Pembelian" />;
}
