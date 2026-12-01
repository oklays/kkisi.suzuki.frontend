import { KosipaError, maskPhone } from '@koperasi/domain/kosipa';
import type { CapabilitySet } from '@koperasi/domain/console/capabilities';
import { sanitizeAuditDetail } from '@koperasi/domain/console/identity-link';
import {
  MAX_EXPLICIT, normalizeIndonesianMobile, parsePage, parseSelection, parseWajibLinkFilter, renderWajibMessage, validateTemplate, wajibLinkCsv,
  whatsappStatus, type QueueMember, type Selection, type WajibLinkFilter, type WhatsAppStatus,
} from '@koperasi/domain/kosipa/wajib-link';
import type { AuditLog } from '../console/identity-links.ts';

/**
 * Link Simpanan Wajib (console): read-only member list for sharing the PWA link, a sequential WhatsApp queue (wa.me, one per click) and a
 * CSV export for a WhatsApp Business broadcast list. Nothing here writes business data. Every share event is audited without the phone number.
 * Access: kosipa.savings.view for the link itself; the member list also needs kosipa.member.view; the CSV needs kosipa.report.export.
 */
export type WajibLinkRow = { id: number; name: string; nik: string; section: string | null; location: string | null; phone: string | null; wajibAmount: string | null };
export interface WajibLinkReader {
  list(filter: WajibLinkFilter, limit: number, offset: number): Promise<{ rows: WajibLinkRow[]; total: number; validTotal: number }>;
  options(): Promise<{ sections: string[]; locations: string[] }>;
  /** Selected members after `afterId` (keyset, ascending id), at most `limit`. */
  batch(selection: Selection, afterId: number, limit: number): Promise<WajibLinkRow[]>;
}
/** Last share outcome per member, read back from the append-only console audit store (the permanent send status). */
export interface WajibLinkStatusReader { lastOutcomes(memberIds: readonly number[]): Promise<Map<number, { outcome: 'SENT' | 'SKIPPED'; at: string }>> }
export type WajibLinkPorts = { reader: WajibLinkReader; status: WajibLinkStatusReader | null; audit: AuditLog; now: () => Date };
export type WajibLinkActor = { userId: number; capabilities: CapabilitySet; requestId: string };

export const MAX_EXPORT = 5000;
const BATCH_MAX = 25;

const canShare = (a: WajibLinkActor) => a.capabilities.has('kosipa.savings.view');
const canList = (a: WajibLinkActor) => canShare(a) && a.capabilities.has('kosipa.member.view');
async function denied(ports: WajibLinkPorts, actor: WajibLinkActor, what: string): Promise<never> {
  await ports.audit.append({ actorUserId: actor.userId, action: 'kosipa.wajib_link.denied', subjectType: 'wajib_link', subjectId: 'link:simpanan-wajib', outcome: 'denied',
    requestId: actor.requestId, detail: sanitizeAuditDetail({ what }) ?? undefined, occurredAt: ports.now() }).catch(() => undefined);
  throw new KosipaError('FORBIDDEN');
}
const maskNik = (nik: string) => (nik.length <= 4 ? '••••' : '••••' + nik.slice(-4));

export type WajibLinkListItem = { id: number; name: string; maskedNik: string; section: string | null; location: string | null; wajibAmount: string | null;
  whatsapp: WhatsAppStatus; maskedPhone: string | null; lastShare: { outcome: 'SENT' | 'SKIPPED'; at: string } | null };
export type WajibLinkList = { items: WajibLinkListItem[]; total: number; validTotal: number; page: number; size: number; pageCount: number; filter: WajibLinkFilter };

/** GET members: active members only (legacy KOSIPA rule), parameterised filters, paged on the server. No raw phone number leaves the server. */
export async function listWajibLinkMembers(ports: WajibLinkPorts, actor: WajibLinkActor, raw: Record<string, unknown>): Promise<WajibLinkList> {
  if (!canList(actor)) return denied(ports, actor, 'list');
  const filter = parseWajibLinkFilter(raw), { page, size } = parsePage(raw);
  const { rows, total, validTotal } = await ports.reader.list(filter, size, (page - 1) * size);
  const last = ports.status ? await ports.status.lastOutcomes(rows.map((r) => r.id)).catch(() => new Map()) : new Map();
  return {
    items: rows.map((r) => ({ id: r.id, name: r.name, maskedNik: maskNik(r.nik), section: r.section, location: r.location, wajibAmount: r.wajibAmount,
      whatsapp: whatsappStatus(r.phone), maskedPhone: maskPhone(normalizeIndonesianMobile(r.phone) ?? r.phone), lastShare: last.get(r.id) ?? null })),
    total, validTotal, page, size, pageCount: Math.max(1, Math.ceil(total / size)), filter,
  };
}
export async function wajibLinkOptions(ports: WajibLinkPorts, actor: WajibLinkActor): Promise<{ sections: string[]; locations: string[] }> {
  if (!canList(actor)) return denied(ports, actor, 'options');
  return ports.reader.options();
}

/** POST batch: the next members of a selection for the WhatsApp queue, with the normalised number needed to open wa.me. */
export async function resolveWajibLinkBatch(ports: WajibLinkPorts, actor: WajibLinkActor, body: unknown): Promise<{ members: QueueMember[] }> {
  if (!canList(actor)) return denied(ports, actor, 'batch');
  const b = (body ?? {}) as Record<string, unknown>;
  const selection = parseSelection(b.selection);
  const cursor = Number(b.cursor ?? 0), limit = Number(b.limit ?? 10);
  if (!selection || !Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > BATCH_MAX) throw new KosipaError('FILTER_INVALID');
  const rows = await ports.reader.batch(selection, cursor, limit);
  return { members: rows.map((r) => ({ id: r.id, name: r.name, masked: maskNik(r.nik), whatsapp: whatsappStatus(r.phone), phone: normalizeIndonesianMobile(r.phone) })) };
}

/** POST event: copy/share of the link, or a member sent/skipped in the queue. Audited without any phone number or name. */
export async function recordWajibLinkEvent(ports: WajibLinkPorts, actor: WajibLinkActor, body: unknown): Promise<{ ok: true }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const event = b.event;
  if (event === 'copy' || event === 'share') {
    if (!canShare(actor)) return denied(ports, actor, String(event));
    await ports.audit.append({ actorUserId: actor.userId, action: `kosipa.wajib_link.${event}`, subjectType: 'wajib_link', subjectId: 'link:simpanan-wajib', outcome: 'success',
      requestId: actor.requestId, detail: sanitizeAuditDetail({ channel: event === 'share' ? 'wa_me' : 'clipboard' }) ?? undefined, occurredAt: ports.now() });
    return { ok: true };
  }
  if (event !== 'sent' && event !== 'skipped') throw new KosipaError('FILTER_INVALID');
  if (!canList(actor)) return denied(ports, actor, String(event));
  const memberId = Number(b.memberId);
  const reason = typeof b.reason === 'string' && ['EMPTY', 'INVALID', 'ADMIN'].includes(b.reason) ? b.reason : null;
  if (!Number.isSafeInteger(memberId) || memberId <= 0 || (event === 'skipped' && !reason)) throw new KosipaError('FILTER_INVALID');
  await ports.audit.append({ actorUserId: actor.userId, action: `kosipa.wajib_link.${event}`, subjectType: 'member', subjectId: `member:${memberId}`, outcome: 'success',
    requestId: actor.requestId, detail: sanitizeAuditDetail({ channel: 'wa_me', ...(reason ? { reason } : {}) }) ?? undefined, occurredAt: ports.now() });
  return { ok: true };
}

export type ExportFile = { filename: string; contentType: string; body: string };
/** POST export: CSV (nama, nomor_whatsapp 62…, pesan) for a WhatsApp Business broadcast list. Export allow-list holders only; audited with counts. */
export async function exportWajibLinkCsv(ports: WajibLinkPorts, actor: WajibLinkActor, body: unknown, link: string): Promise<ExportFile> {
  if (!canList(actor) || !actor.capabilities.has('kosipa.report.export')) return denied(ports, actor, 'export');
  const b = (body ?? {}) as Record<string, unknown>;
  const selection = parseSelection(b.selection);
  if (!selection || typeof b.template !== 'string' || validateTemplate(b.template)) throw new KosipaError('FILTER_INVALID');
  const message = renderWajibMessage(b.template, link);
  const members: { name: string; phone: string | null }[] = [];
  let cursor = 0;
  while (members.length < MAX_EXPORT) {
    const rows = await ports.reader.batch(selection, cursor, Math.min(500, MAX_EXPORT - members.length));
    if (!rows.length) break;
    for (const r of rows) members.push({ name: r.name, phone: normalizeIndonesianMobile(r.phone) });
    cursor = rows[rows.length - 1].id;
    if (selection.mode === 'ids' && members.length >= Math.min(selection.ids.length, MAX_EXPLICIT)) break;
  }
  const csv = wajibLinkCsv(members, message);
  await ports.audit.append({ actorUserId: actor.userId, action: 'kosipa.wajib_link.export', subjectType: 'wajib_link', subjectId: 'link:simpanan-wajib', outcome: 'success',
    requestId: actor.requestId, detail: sanitizeAuditDetail({ mode: selection.mode, rows: csv.rows, skipped: csv.skipped, format: 'csv' }) ?? undefined, occurredAt: ports.now() });
  const day = ports.now().toISOString().slice(0, 10);
  return { filename: `link-simpanan-wajib-${day}.csv`, contentType: 'text/csv; charset=utf-8', body: csv.body };
}
