import { PurchaseRelated } from '@/components/purchase/PurchaseRelated';
import { requirePagePermission } from '@/infrastructure/auth/page-guard';

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string; returnId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePagePermission('purchase_view');
  return <PurchaseRelated auth={auth} params={params} searchParams={searchParams} type="return" />;
}
