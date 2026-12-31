import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { resolveConsoleAccess } from '@koperasi/application/console/capabilities';
import {
  exportWajibLinkCsv, listWajibLinkMembers, recordWajibLinkEvent, resolveWajibLinkBatch, sendWajibBlastBatch, wajibBlastStatus, wajibLinkOptions,
  type ShareOutcome, type WajibLinkActor, type WajibLinkPorts, type WajibLinkStatusReader,
} from '@koperasi/application/kosipa/wajib-link';
import { parseMemberAppOrigin, wajibLink } from '@koperasi/domain/kosipa/wajib-link';
import { guard, json, type AuthServices } from '../auth/http.ts';
import { getContainer } from '../auth/container.ts';
import { prisma } from '../db/prisma.ts';
import { consolePrisma } from '../db/prisma-console.ts';
import { PrismaKosipaWajibLinkReader } from '../repositories/kosipa-wajib-link.repository.ts';
import { wajibBlastPorts } from './apicoid-whatsapp.ts';
import { secureBlastAccess } from './secure-link-blast.ts';
import { consoleEnabled } from './flags.ts';
import { kosipaFailure, queryParams } from './kosipa-http.ts';
import { kosipaServices } from './services.ts';

/** PWA origin of the shared link (MEMBER_APP_ORIGIN); null = not configured (the page fails closed). HTTPS required in production. */
export function memberAppOrigin(env: Record<string, string | undefined> = process.env): string | null {
  return parseMemberAppOrigin(env.MEMBER_APP_ORIGIN, env.APP_ENV === 'production');
}
export function memberAppLink(env: Record<string, string | undefined> = process.env): string | null {
  const origin = memberAppOrigin(env);
  return origin ? wajibLink(origin) : null;
}

/** Permanent send status = the last sent/skipped/failed event per member in the append-only console audit store (no extra table). */
export class PrismaWajibLinkStatusReader implements WajibLinkStatusReader {
  private readonly db: PrismaClient;
  constructor(db: PrismaClient) { this.db = db; }
  async lastOutcomes(memberIds: readonly number[]) {
    const out = new Map<number, { outcome: ShareOutcome; at: string }>();
    if (!memberIds.length) return out;
    const rows = await this.db.$queryRaw<{ subject_id: string; action: string; at: Date }[]>(Prisma.sql`SELECT subject_id, action, MAX(occurred_at) AS at
      FROM console_audit_event WHERE subject_type = 'member' AND action IN ('kosipa.wajib_link.sent', 'kosipa.wajib_link.skipped', 'kosipa.wajib_link.failed', 'kosipa.wajib_link.queued')
      AND subject_id IN (${Prisma.join(memberIds.map((id) => `member:${id}`))}) GROUP BY subject_id, action`);
    for (const r of rows) {
      const id = Number(r.subject_id.slice(7)), outcome: ShareOutcome = r.action.endsWith('.sent') ? 'SENT' : r.action.endsWith('.queued') ? 'QUEUED' : r.action.endsWith('.failed') ? 'FAILED' : 'SKIPPED', at = new Date(r.at).toISOString();
      const prev = out.get(id);
      if (!prev || prev.at < at) out.set(id, { outcome, at });
    }
    return out;
  }
  async queuedSince(since: Date) {
    const [row] = await this.db.$queryRaw<{ n: bigint | number }[]>(Prisma.sql`SELECT COUNT(*) AS n FROM console_audit_event
      WHERE subject_type = 'member' AND action = 'kosipa.wajib_link.queued' AND occurred_at >= ${since}`);
    return Number(row?.n ?? Number.NaN);
  }
}

/** Ports, or null when KOSIPA reads (console store included) are not configured. */
export function wajibLinkPorts(env: Record<string, string | undefined> = process.env): WajibLinkPorts | null {
  const services = kosipaServices(env);
  if (!services) return null;
  let status: WajibLinkStatusReader | null = null;
  try { status = new PrismaWajibLinkStatusReader(consolePrisma()); } catch { status = null; }
  return { reader: new PrismaKosipaWajibLinkReader(prisma), status, audit: services.audit, now: services.now, blast: wajibBlastPorts(env) };
}

type Op = 'members' | 'options' | 'batch' | 'event' | 'export' | 'blast';
/**
 * /api/kosipa/wajib-link/*: GET members|options|blast (session); POST batch|event|export|blast (session + same-origin JSON + CSRF token).
 * GET blast = whether the WhatsApp API blast is available and in which mode; POST blast = send the next batch (api.co.id, apicoid-whatsapp.ts).
 * Capabilities come from resolveConsoleAccess (KASIR/CASHIER roles never hold KOSIPA capabilities); each use case checks its own.
 */
export async function handleWajibLink(services: AuthServices, request: Request, op: Op): Promise<Response> {
  try {
    if (!consoleEnabled()) return json(404, { error: 'NOT_FOUND' });
    if (request.headers.get('sec-fetch-site') === 'cross-site') return json(403, { error: 'CROSS_SITE' });
    const write = request.method !== 'GET';
    const g = write ? await guard(services, request, { csrf: true }) : await guard(services, request);
    if (!g.ok) return g.response;
    const ports = wajibLinkPorts();
    const kosipa = kosipaServices();
    if (!ports || !kosipa) return json(503, { error: 'KOSIPA_UNAVAILABLE' });
    const access = await resolveConsoleAccess({ permissions: getContainer().capabilities, kosipa }, { userId: g.ctx.userId, roleId: g.ctx.roleId, canSwitchBranch: g.ctx.canSwitchBranch });
    const actor: WajibLinkActor = { userId: g.ctx.userId, capabilities: access.capabilities, requestId: randomUUID() };
    const body = write ? await request.json().catch(() => null) : null;
    if (op === 'members') return json(200, await listWajibLinkMembers(ports, actor, queryParams(request)), { 'Cache-Control': 'no-store' });
    if (op === 'options') return json(200, await wajibLinkOptions(ports, actor), { 'Cache-Control': 'no-store' });
    if (op === 'batch') return json(200, await resolveWajibLinkBatch(ports, actor, body), { 'Cache-Control': 'no-store' });
    if (op === 'event') return json(200, await recordWajibLinkEvent(ports, actor, body));
    const link = memberAppLink();
    if (!link) return json(503, { error: 'MEMBER_APP_ORIGIN_UNCONFIGURED' });
    if (op === 'blast') {
      // Personal secure links need the secure link operator grant (ISSUE_LINK), checked per request; only looked up when the blast itself is on.
      // GET status is read-only: the operator policy is evaluated on the session validated above (browsers send no Origin on a GET).
      const secure = !ports.blast ? undefined : write ? await secureBlastAccess(request)
        : await secureBlastAccess(request, process.env, { ctx: { userId: g.ctx.userId, roleId: g.ctx.roleId, companyId: g.ctx.companyId, canSwitchBranch: g.ctx.canSwitchBranch }, capabilities: access.capabilities });
      return json(200, write ? await sendWajibBlastBatch(ports, actor, body, link, secure) : await wajibBlastStatus(ports, actor, link, secure), { 'Cache-Control': 'no-store' });
    }
    const file = await exportWajibLinkCsv(ports, actor, body, link);
    return new Response(file.body, { status: 200, headers: { 'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    return kosipaFailure(services, 'kosipa_wajib_link_failed', error);
  }
}
