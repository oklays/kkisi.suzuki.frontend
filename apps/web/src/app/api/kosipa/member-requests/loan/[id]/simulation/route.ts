import { getContainer } from '@/infrastructure/auth/container';
import { withServices } from '@/infrastructure/auth/route-helpers';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { handleSimulateLoanApplication } from '@/infrastructure/console/kosipa-command-http';
import { kosipaCommandServices } from '@/infrastructure/console/services';

export const dynamic = 'force-dynamic';
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const enabled = consoleEnabled();
  return withServices(services => handleSimulateLoanApplication(services, request, id, {
    enabled, permissions: getContainer().capabilities, ports: enabled ? kosipaCommandServices() : null,
  }));
}
