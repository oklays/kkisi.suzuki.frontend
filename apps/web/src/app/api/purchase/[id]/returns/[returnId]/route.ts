import { handlePurchaseReturnDetail } from '@/infrastructure/purchase/read-handlers';
import { withServices } from '@/infrastructure/auth/route-helpers';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; returnId: string }> }) {
  const { id, returnId } = await params;
  return withServices((services) => handlePurchaseReturnDetail(services, request, id, returnId));
}
