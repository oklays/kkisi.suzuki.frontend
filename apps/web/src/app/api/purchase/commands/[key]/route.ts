import { withServices } from '@/infrastructure/auth/route-helpers';
import { handlePurchaseCommandResult } from '@/infrastructure/purchase/command-handlers';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return withServices((services) => handlePurchaseCommandResult(services, request, key));
}
