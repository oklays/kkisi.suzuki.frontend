import { withServices } from '@/infrastructure/auth/route-helpers';
import { handlePurchaseDocument } from '@/infrastructure/purchase/documents';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withServices((services) => handlePurchaseDocument(services, request, id));
}
