import { handlePurchaseReportExport } from '@/infrastructure/purchase/report-export';
import { withServices } from '@/infrastructure/auth/route-helpers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return withServices((services) => handlePurchaseReportExport(services, request));
}
