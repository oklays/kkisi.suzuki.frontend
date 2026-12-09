import { parsePurchaseCommandKey } from '@koperasi/domain/purchase';
import {
  isPurchaseInputError, parsePurchaseCommand, purchaseCommandPermissions, type PurchaseCommandRepository,
} from '@koperasi/application/purchase/commands';
import { guard, json, type AuthServices } from '../auth/http.ts';
import { prisma } from '../db/prisma.ts';
import { purchaseWritePrisma } from '../db/prisma-purchase-write.ts';
import { PrismaPurchaseCommandRepository } from '../repositories/prisma-purchase-command.repository.ts';
import { purchaseModuleEnabled } from '../../features/purchase/flags.ts';

const MAX_BODY_BYTES = 256 * 1024;

function store(): PurchaseCommandRepository {
  return new PrismaPurchaseCommandRepository(purchaseWritePrisma());
}

function recoveryStore(): PurchaseCommandRepository {
  if (process.env.PURCHASE_METADATA_READS !== '1') throw new Error('WRITE_NOT_CONFIGURED');
  return new PrismaPurchaseCommandRepository(prisma);
}

async function readCommand(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES || !request.body) return null;
  const chunks: Uint8Array[] = [];
  const reader = request.body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function failure(services: AuthServices, caught: unknown) {
  const code = isPurchaseInputError(caught) ? caught.code : caught instanceof Error && caught.message === 'WRITE_NOT_CONFIGURED'
    ? 'WRITE_NOT_CONFIGURED' : 'PURCHASE_UNAVAILABLE';
  const status =
    code === 'FORBIDDEN' ? 403 :
    code === 'NOT_FOUND' ? 404 :
    code === 'WRITE_NOT_CONFIGURED' || code === 'PURCHASE_UNAVAILABLE' ? 503 :
    code === 'UNSUPPORTED_POLICY' ? 422 :
    code === 'WRITER_FENCED' ? 423 :
    ['INVALID_INPUT', 'INVALID_QUANTITY', 'QUANTITY_OVERFLOW', 'MONEY_OVERFLOW', 'INVALID_PAYMENT'].includes(code) ? 400 : 409;
  services.deps.log('purchase_command_rejected', { code });
  const field = isPurchaseInputError(caught) ? caught.field : undefined;
  return json(status, { error: code, ...(field ? { field } : {}) }, status === 503 ? { 'Retry-After': '3' } : {});
}

export async function handlePurchaseCommand(services: AuthServices, request: Request, factory = store) {
  if (!purchaseModuleEnabled()) return json(404, { error: 'NOT_FOUND' });
  const auth = await guard(services, request, { permission: 'purchase_view', csrf: true });
  if (!auth.ok) return auth.response;
  const start = Date.now();
  try {
    const command = parsePurchaseCommand(await readCommand(request));
    for (const permission of purchaseCommandPermissions(command)) {
      if (!await auth.ctx.hasPermission(permission)) return json(403, { error: 'FORBIDDEN' });
    }
    const result = await factory().execute(auth.ctx, command, services.deps.clock.now());
    services.deps.log('purchase_command_committed', { operation: command.operation, companyId: auth.ctx.companyId,
      purchaseId: result.purchaseId, eventId: result.eventId, replayed: result.replayed, elapsedMs: Date.now() - start });
    return json(command.operation === 'create' && !result.replayed ? 201 : 200, { result });
  } catch (error) { return failure(services, error); }
}

export async function handlePurchaseCommandResult(services: AuthServices, request: Request, rawKey: string, factory = recoveryStore) {
  if (!purchaseModuleEnabled()) return json(404, { error: 'NOT_FOUND' });
  const auth = await guard(services, request, { permission: 'purchase_view' });
  if (!auth.ok) return auth.response;
  try {
    const result = await factory().result(auth.ctx, parsePurchaseCommandKey(rawKey));
    if (!result) return json(404, { error: 'NOT_FOUND' });
    for (const permission of result.permissions) {
      if (!await auth.ctx.hasPermission(permission)) return json(404, { error: 'NOT_FOUND' });
    }
    return json(200, { result: { ...result.result, replayed: true } });
  } catch (error) { return failure(services, error); }
}
