import { handleStockOpnameImport } from '@/infrastructure/inventory/handlers';
import { withServices } from '@/infrastructure/auth/route-helpers';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) { return withServices((services) => handleStockOpnameImport(services, request)); }
