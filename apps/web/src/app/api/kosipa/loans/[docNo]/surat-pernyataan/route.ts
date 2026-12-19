import { getContainer } from '@/infrastructure/auth/container';
import { withServices } from '@/infrastructure/auth/route-helpers';
import { handleLoanStatementPdfExport } from '@/infrastructure/console/document-pdf-handlers';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { kosipaServices } from '@/infrastructure/console/services';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ docNo: string }> }) {
  const { docNo } = await context.params;
  const enabled = consoleEnabled();
  return withServices(services => handleLoanStatementPdfExport(services, request, {
    enabled, permissions: getContainer().capabilities, ports: enabled ? kosipaServices() : null,
  }, { docNo }));
}
