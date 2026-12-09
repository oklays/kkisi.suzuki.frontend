import { PurchaseListPage } from '@/components/purchase/PurchaseListPage';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';

export const metadata = { title: 'Laporan Pembelian · Koperasi Suzuki Mart' };

export default async function PurchaseReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireConsoleSession({ next: '/purchase/report' });
  return <PurchaseListPage auth={auth} searchParams={searchParams} report />;
}
