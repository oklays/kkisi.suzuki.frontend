import { notFound } from 'next/navigation';
import { ConsolePageFrame } from '@/components/console/ConsolePageFrame';
import { purchaseModuleEnabled } from '@/features/purchase/flags';
import { consoleEnabled } from '@/infrastructure/console/flags';
import '@/app/console/console.css';
import '@/app/console/sidebar.css';
import '@/components/purchase/purchase.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pembelian · Koperasi Suzuki Mart' };

export default function PurchaseLayout({ children }: { children: React.ReactNode }) {
  if (!consoleEnabled() || !purchaseModuleEnabled()) notFound();
  return <ConsolePageFrame next="/purchase">{children}</ConsolePageFrame>;
}
