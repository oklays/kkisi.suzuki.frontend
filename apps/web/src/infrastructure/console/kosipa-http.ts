import { randomUUID } from 'node:crypto';
import { KosipaError } from '@koperasi/domain/kosipa';
import type { CapabilitySet } from '@koperasi/domain/console/capabilities';
import { resolveConsoleAccess, type ExportPolicy, type KosipaWriteSources, type PermissionSetSource } from '@koperasi/application/console/capabilities';
import type { IdentityPorts } from '@koperasi/application/console/identity-links';
import { errorResponse, guard, json, type AuthServices } from '../auth/http.ts';

/**
 * Shared gate for the read-only KOSIPA API (payroll, loans, ...). Order: feature flag -> session -> services present -> server-side
 * capabilities. Use cases then re-check, audit BEFORE reading, and read bounded pages. Failures are code-only.
 */
export type KosipaApiBase = Pick<IdentityPorts, 'links' | 'kosipa' | 'audit' | 'now'> & { exportPolicy?: ExportPolicy } & KosipaWriteSources;
export type KosipaApiDeps<P extends KosipaApiBase> = { enabled: boolean; permissions: PermissionSetSource; ports: P | null };
export type KosipaActor = { userId: number; capabilities: CapabilitySet; requestId: string };

const STATUS: Record<string, number> = { FORBIDDEN: 403, NOT_FOUND: 404, FORMAT_INVALID: 400, PERIOD_INVALID: 400, FILTER_INVALID: 400, CURSOR_INVALID: 400, DOC_NO_INVALID: 400, NIK_INVALID: 400, MEMBER_ID_INVALID: 400, EXPORT_RATE_LIMITED: 429, EXPORT_TOO_LARGE: 413, EXPORT_SOURCE_UNAVAILABLE: 503, AMOUNT_INVALID: 502,
  LOAN_STATEMENT_AMBIGUOUS: 409, BLAST_UNAVAILABLE: 503, BLAST_GATEWAY_UNAVAILABLE: 503, BLAST_RATE_LIMITED: 429, BLAST_MODE_CHANGED: 409, BLAST_TEMPLATE_UNSUPPORTED: 409, BLAST_DEADLINE_INVALID: 400, BLAST_SECURE_UNAVAILABLE: 503, BLAST_QUOTA_UNKNOWN: 503 };

export async function kosipaActor<P extends KosipaApiBase>(services: AuthServices, request: Request, deps: KosipaApiDeps<P>): Promise<{ response: Response } | { actor: KosipaActor; ports: P }> {
  if (!deps.enabled) return { response: json(404, { error: 'NOT_FOUND' }) };
  const g = await guard(services, request);            // GET: session required, no CSRF token (nothing is written)
  if (!g.ok) return { response: g.response };
  if (!deps.ports) return { response: json(503, { error: 'KOSIPA_UNAVAILABLE' }) };
  const access = await resolveConsoleAccess({ permissions: deps.permissions, kosipa: deps.ports }, { userId: g.ctx.userId, roleId: g.ctx.roleId, canSwitchBranch: g.ctx.canSwitchBranch });
  return { actor: { userId: g.ctx.userId, capabilities: access.capabilities, requestId: randomUUID() }, ports: deps.ports };
}

export function kosipaFailure(services: AuthServices, event: string, error: unknown): Response {
  if (error instanceof KosipaError) return json(STATUS[error.code] ?? 400, { error: error.code }, error.code === 'EXPORT_RATE_LIMITED' || error.code === 'BLAST_RATE_LIMITED' ? { 'Retry-After': '60' } : {});
  if (error instanceof Error && error.name !== 'AuthError') { services.deps.log(event, {}); return json(503, { error: 'KOSIPA_UNAVAILABLE' }); }
  return errorResponse(services, error);
}

export const queryParams = (request: Request): Record<string, string> => { const q: Record<string, string> = {}; for (const [k, v] of new URL(request.url).searchParams) if (!(k in q)) q[k] = v; return q; };
export const notFound = (): Response => json(404, { error: 'NOT_FOUND' });
