import { handlePurchaseReport } from '@/infrastructure/purchase/read-handlers';
import { withServices } from '@/infrastructure/auth/route-helpers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return withServices((services) => handlePurchaseReport(services, request));
}
