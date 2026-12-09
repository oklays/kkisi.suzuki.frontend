import { withServices } from '@/infrastructure/auth/route-helpers';
import { handlePurchaseCommand } from '@/infrastructure/purchase/command-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return withServices((services) => handlePurchaseCommand(services, request));
}
