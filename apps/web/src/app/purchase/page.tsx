import { PurchaseListPage } from '@/components/purchase/PurchaseListPage';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireConsoleSession({ next: '/purchase' });
  return <PurchaseListPage auth={auth} searchParams={searchParams} />;
}
