import { InventoryManagement, type InventoryRepository } from '@koperasi/application/inventory';
import { InventoryError, canSuperviseInventory } from '@koperasi/domain/inventory';
import { guard, json, readJson, type AuthServices } from '../auth/http.ts';
import { inventoryRepository } from './services.ts';
import { inventoryErrorResponse } from './http-errors.ts';
import { handleReadStockOpnames, handleReadWarehouses } from './read-handlers.ts';
export { handleInventoryItems } from './read-handlers.ts';

type Factory = (write: boolean) => InventoryRepository;
export async function handleStockOpnames(services: AuthServices, request: Request, repoFactory: Factory = inventoryRepository): Promise<Response> {
  if (request.method === 'GET') return handleReadStockOpnames(services, request, repoFactory);
  const g = await guard(services, request, { permission: 'inventory_so', csrf: true });
  if (!g.ok) return g.response;
  try {
    const raw = await readJson(request, 6000);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InventoryError('INVALID_INPUT');
    const body = raw as Record<string, unknown>;
    if (!['create', 'count', 'approve', 'cancel'].includes(String(body.action))) throw new InventoryError('INVALID_INPUT');
    const management = new InventoryManagement(repoFactory(true)), now = services.deps.clock.now();
    const ctx = { ...g.ctx, canSupervise: canSuperviseInventory(g.ctx.roleId) };
    let output: object, id: number;
    if (body.action === 'create') { const document = await management.create(ctx, body, now); output = { document }; id = document.id; }
    else if (body.action === 'count') { const detail = await management.count(ctx, body, now); output = { detail }; id = detail.document.id; }
    else if (body.action === 'approve') { const detail = await management.approve(ctx, body.id as number, now, body.force ?? false); output = { detail }; id = detail.document.id; }
    else { await management.cancel(ctx, body.id as number, now); output = { canceled: true }; id = body.id as number; }
    services.deps.log(`inventory_${body.action}`, { actorId: g.ctx.userId, companyId: g.ctx.companyId, documentId: id, ...(body.force === true ? { forced: true } : {}) });
    return json(200, output);
  } catch (error) { return inventoryErrorResponse(services, error); }
}
/** Count sheets of up to 5,000 lines exceed the 6 KB budget of the single-count actions, so they have their own route and budget. */
export const STOCK_OPNAME_IMPORT_MAX_BYTES = 900_000;
export async function handleStockOpnameImport(services: AuthServices, request: Request, repoFactory: Factory = inventoryRepository): Promise<Response> {
  const g = await guard(services, request, { permission: 'inventory_so', csrf: true });
  if (!g.ok) return g.response;
  try {
    const body = await readJson(request, STOCK_OPNAME_IMPORT_MAX_BYTES);
    if (!body) throw new InventoryError('INVALID_INPUT');
    const management = new InventoryManagement(repoFactory(true));
    const result = await management.importCounts({ ...g.ctx, canSupervise: false }, body, services.deps.clock.now());
    const { dryRun, id } = body as { dryRun: boolean; id: number };
    if (!dryRun && result.detail) services.deps.log('inventory_import', { actorId: g.ctx.userId, companyId: g.ctx.companyId, documentId: id, lines: result.accepted });
    return json(200, result);
  } catch (error) { return inventoryErrorResponse(services, error); }
}
export async function handleWarehouses(services: AuthServices, request: Request, repoFactory: Factory = inventoryRepository): Promise<Response> {
  if (request.method === 'GET') return handleReadWarehouses(services, request, repoFactory);
  const g = await guard(services, request, { permission: 'inventory_view', csrf: true });
  if (!g.ok) return g.response;
  if (!g.ctx.canSwitchBranch) return json(403, { error: 'FORBIDDEN' });
  try {
    const body = await readJson(request, 3000);
    const management = new InventoryManagement(repoFactory(true));
    const warehouse = await management.saveWarehouse(g.ctx, body);
    services.deps.log('inventory_warehouse_saved', { actorId: g.ctx.userId, companyId: g.ctx.companyId, warehouseId: warehouse.id });
    return json(200, { warehouse });
  } catch (error) { return inventoryErrorResponse(services, error); }
}
