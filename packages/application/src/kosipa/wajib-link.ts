import { KosipaError, maskPhone } from '@koperasi/domain/kosipa';
import { WAJIB_LINK_DAYS } from '@koperasi/domain/kosipa/savings-policy';
import type { CapabilitySet } from '@koperasi/domain/console/capabilities';
import { sanitizeAuditDetail } from '@koperasi/domain/console/identity-link';
import {
  BLAST_BATCH_MAX, BLAST_BUTTON_TEXT, BLAST_RESEND_WINDOW_MS, MAX_EXPLICIT, blastDeadlineLabel, blastMessageBody, normalizeIndonesianMobile, parsePage,
  parseSelection, parseWajibLinkFilter, renderWajibMessage, secureMessageBody, templateParam, templateVariables, urlButtonParameter, validateTemplate, wajibLinkCsv,
  whatsappStatus, wibDateTimeLabel, type BlastLinkKind, type BlastMode, type BlastOutcome, type BlastSkipReason, type QueueMember, type Selection, type WajibLinkFilter,
  type WhatsAppStatus,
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
/** QUEUED: a queueing gateway took the message; it is not known to be sent. */
export type ShareOutcome = 'SENT' | 'QUEUED' | 'SKIPPED' | 'FAILED';
export interface WajibLinkStatusReader { 
  lastOutcomes(memberIds: readonly number[]): Promise<Map<number, { outcome: ShareOutcome; at: string }>>;
  /** Messages queued since `since`, by every officer together. */
  queuedSince(since: Date): Promise<number>;
}
export type WajibLinkPorts = { reader: WajibLinkReader; status: WajibLinkStatusReader | null; audit: AuditLog; now: () => Date; blast?: WajibBlastPorts | null };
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
  whatsapp: WhatsAppStatus; maskedPhone: string | null; lastShare: { outcome: ShareOutcome; at: string } | null };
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

// ------------------------------------------------------------------------------------------------------ WhatsApp blast (API)
/** The configured WhatsApp template as the gateway reports it (null = it does not exist there). */
export type BlastTemplateInfo = { name: string; language: string; status: string; category: string | null; header: string | null; body: string; buttonText: string | null; buttonUrl: string | null;
  /** The full personal URL is body {{3}} and there is no button (secure link only). */
  linkInBody?: boolean };
export type BlastMessage = { to: string } & (
  | { kind: 'TEMPLATE'; name: string; language: string; bodyParams: string[]; buttonParam: string | null }
  | { kind: 'MESSAGE'; body: string; buttonText: string; url: string });
/** A refused or failed send. `fatal` = the gateway itself is unusable (auth, rate limit, outage): the run stops instead of failing every member. */
export class BlastGatewayError extends Error {
  readonly code: string; readonly fatal: boolean;
  constructor(code: string, fatal = false) { super(code); this.name = 'BlastGatewayError'; this.code = code; this.fatal = fatal; }
}
export type GatewayInfo = { sender: string; template: BlastTemplateInfo | null; secureTemplate?: BlastTemplateInfo | null };
export interface WhatsAppBlastGateway {
  /** Sender, the shared-link template and the personal (secure) link template, as the provider reports them. */
  describe(): Promise<GatewayInfo>;
  /** Optional check of a recipient before a personal link is issued, so a refused member keeps the earlier link. Throws BlastGatewayError. */
  prepare?(recipient: { to: string; name: string }): Promise<void>;
  /** Accepted by the gateway (not yet delivered to the handset); `queued` = not even handed to WhatsApp yet. Throws BlastGatewayError. */
  send(message: BlastMessage): Promise<{ messageId: string; queued?: boolean }>;
}
export type WajibBlastPorts = {
  gateway: WhatsAppBlastGateway;
  /** Audit channel of the provider behind the gateway. */
  channel?: 'api_co_id' | 'meta' | 'octopush';
  /** The gateway can only send personal secure links, never the shared link. */
  secureOnly?: boolean;
  /** Most links per rolling 24 h, all officers together. Not known how many were used = nothing is sent. */
  dailyLinkMax?: number;
  /** Deployment allow-list on top of the list capabilities. */
  mayBlast(userId: number): boolean;
  /** Test mode: only these numbers receive anything. null = no restriction (production). */
  testRecipients: ReadonlySet<string> | null;
  throttle?: { consume(userId: number): { allowed: true } | { allowed: false; retryAfterSec: number } };
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
};

/** The secure link service refused a member (`fatal` = the service itself is off or broken: stop the run). */
export class SecureLinkRefused extends Error {
  readonly code: string; readonly fatal: boolean;
  constructor(code: string, fatal = false) { super(code); this.name = 'SecureLinkRefused'; this.code = code; this.fatal = fatal; }
}
/**
 * Personal secure links (spec 22) for the blast, already bound to the authorised operator (ISSUE_LINK). `issue` creates the link without sending
 * anything (channel COPY); the blast sends it and reports the delivery back; a link that could not be sent is revoked again.
 */
export interface SecureLinkIssuer {
  /** Link up to the token, e.g. https://smart.kkisitb2.id/simpanan-sukarela?k= (to check the template's URL button). */
  readonly linkPrefix: string;
  issue(memberId: number): Promise<{ linkRef: string; url: string; expiresAt: number }>;
  delivered(linkRef: string, status: 'SENT' | 'QUEUED' | 'FAILED', providerRef: string | null, error: string | null): Promise<void>;
  revoke(linkRef: string, reason: string): Promise<void>;
}
/** What the infrastructure found about the secure link kind for this request: available (with issuer), or why not. */
export type SecureAccess = { issuer: SecureLinkIssuer } | { unavailable: 'UNCONFIGURED' | 'NOT_ALLOWED' };

type Plan = { mode: BlastMode; needsDeadline: boolean; template: BlastTemplateInfo | null; buttonParam: string | null } | { mode: null; reason: 'TEMPLATE_UNSUPPORTED' };
/** Body {{1}} name and optional {{2}}, no header variable. */
const fitsBody = (t: BlastTemplateInfo) => {
  const body = templateVariables(t.body);
  return templateVariables(t.header).length === 0 && (body.length === 0 || (body.length <= 2 && body.every((v, i) => v === i + 1)));
};
/**
 * TEMPLATE when the template is APPROVED and fits this link (no header variable; body {{1}} name and optional {{2}} deadline; URL button the link
 * can fill). An approved template that does not fit is refused rather than silently replaced by a free-form message.
 */
export function resolveBlastPlan(template: BlastTemplateInfo | null, link: string): Plan {
  if (!template || template.status.toUpperCase() !== 'APPROVED') return { mode: 'MESSAGE', needsDeadline: false, template, buttonParam: null };
  const button = template.buttonUrl ? urlButtonParameter(template.buttonUrl, link) : { ok: true as const, parameter: null };
  if (!fitsBody(template) || !button.ok) return { mode: null, reason: 'TEMPLATE_UNSUPPORTED' };
  return { mode: 'TEMPLATE', needsDeadline: templateVariables(template.body).includes(2), template, buttonParam: button.parameter };
}
/** Secure links use a dynamic URL button, or a standalone {{3}} in the approved v2/v3 body. */
export function resolveSecurePlan(template: BlastTemplateInfo | null, linkPrefix: string): { mode: BlastMode; template: BlastTemplateInfo | null } | { mode: null; reason: 'TEMPLATE_UNSUPPORTED' } {
  if (!template || template.status.toUpperCase() !== 'APPROVED') return { mode: 'MESSAGE', template };
  if (template.linkInBody || template.name === 'share_link_limit_simpanan_wajib_v2' || template.name === 'share_link_limit_simpanan_wajib_v3') {
    // The full private URL must occupy its own line, never part of a third-party URL.
    const variables = template.body.match(/\{\{[^{}]*\}\}/g) ?? [];
    if (template.buttonUrl !== null || template.buttonText !== null || templateVariables(template.header).length ||
        variables.length !== 3 || templateVariables(template.body).join(',') !== '1,2,3' ||
        !/^[ \t]*\{\{\s*3\s*\}\}[ \t]*\r?$/m.test(template.body)) return { mode: null, reason: 'TEMPLATE_UNSUPPORTED' };
    return { mode: 'TEMPLATE', template };
  }
  const sample = `${linkPrefix}${'A'.repeat(43)}`;
  const button = template.buttonUrl ? urlButtonParameter(template.buttonUrl, sample) : { ok: false as const };
  if (!fitsBody(template) || !button.ok || button.parameter === null) return { mode: null, reason: 'TEMPLATE_UNSUPPORTED' };
  return { mode: 'TEMPLATE', template };
}

type PublicTemplate = Omit<BlastTemplateInfo, 'buttonUrl'>;
export type SecureBlastStatus = { available: true; mode: BlastMode; template: PublicTemplate | null } | { available: false; reason: 'UNCONFIGURED' | 'NOT_ALLOWED' | 'TEMPLATE_UNSUPPORTED' };
export type WajibBlastStatus =
  | { available: false; reason: 'UNCONFIGURED' | 'NOT_ALLOWED' | 'GATEWAY_UNAVAILABLE' | 'TEMPLATE_UNSUPPORTED' | 'SECURE_UNCONFIGURED' | 'SECURE_NOT_ALLOWED'; template?: PublicTemplate | null }
  | { available: true; mode: BlastMode; needsDeadline: boolean; sender: string; template: PublicTemplate | null; buttonText: string; testRecipients: number | null; secure: SecureBlastStatus; secureOnly?: boolean;
    /** Links left in the rolling 24 h; `left` null = the count could not be read, so nothing can be sent now. */
    quota?: { max: number; left: number | null } };
const publicTemplate = (t: BlastTemplateInfo | null | undefined): PublicTemplate | null => (t ? { name: t.name, language: t.language, status: t.status, category: t.category, header: t.header, body: t.body, buttonText: t.buttonText } : null);

function secureStatus(info: GatewayInfo, secure: SecureAccess | undefined): SecureBlastStatus {
  if (!secure || 'unavailable' in secure) return { available: false, reason: secure?.unavailable ?? 'UNCONFIGURED' };
  const plan = resolveSecurePlan(info.secureTemplate ?? null, secure.issuer.linkPrefix);
  return plan.mode === null ? { available: false, reason: plan.reason } : { available: true, mode: plan.mode, template: publicTemplate(info.secureTemplate) };
}

/** Links that may still be queued in the rolling 24 h; undefined = no limit configured, null = unknown (fail closed). */
async function linksLeft(ports: WajibLinkPorts): Promise<number | null | undefined> {
  const max = ports.blast?.dailyLinkMax;
  if (max === undefined) return undefined;
  if (!ports.status) return null;
  try {
    const used = await ports.status.queuedSince(new Date(ports.now().getTime() - 24 * 60 * 60 * 1000));
    return Number.isSafeInteger(used) ? Math.max(0, max - used) : null;
  } catch { return null; }
}

/** GET blast: whether this user can blast now, in which mode, from which number. Never returns the API key or any member data. */
export async function wajibBlastStatus(ports: WajibLinkPorts, actor: WajibLinkActor, link: string, secure?: SecureAccess): Promise<WajibBlastStatus> {
  if (!canList(actor)) return denied(ports, actor, 'blast_status');
  const blast = ports.blast;
  if (!blast) return { available: false, reason: 'UNCONFIGURED' };
  if (!blast.mayBlast(actor.userId)) return { available: false, reason: 'NOT_ALLOWED' };
  let info: GatewayInfo;
  try { info = await blast.gateway.describe(); } catch { return { available: false, reason: 'GATEWAY_UNAVAILABLE' }; }
  const testRecipients = blast.testRecipients ? blast.testRecipients.size : null;
  if (blast.secureOnly) {
    const only = secureStatus(info, secure);
    if (!only.available) return { available: false, reason: only.reason === 'UNCONFIGURED' ? 'SECURE_UNCONFIGURED' : only.reason === 'NOT_ALLOWED' ? 'SECURE_NOT_ALLOWED' : only.reason };
    const left = await linksLeft(ports);
    return { available: true, ...(left === undefined ? {} : { quota: { max: blast.dailyLinkMax!, left } }), mode: only.mode, needsDeadline: false, sender: info.sender, template: only.template, buttonText: '', testRecipients, secure: only, secureOnly: true };
  }
  const plan = resolveBlastPlan(info.template, link);
  if (plan.mode === null) return { available: false, reason: plan.reason, template: publicTemplate(info.template) };
  return { available: true, mode: plan.mode, needsDeadline: plan.needsDeadline, sender: info.sender, template: publicTemplate(info.template),
    buttonText: plan.mode === 'TEMPLATE' ? info.template?.buttonText ?? BLAST_BUTTON_TEXT : BLAST_BUTTON_TEXT, testRecipients,
    secure: secureStatus(info, secure) };
}

export type BlastResult = { id: number; name: string; masked: string; outcome: BlastOutcome; reason?: BlastSkipReason | string };
export type BlastBatch = { results: BlastResult[]; cursor: number; done: boolean; halted: string | null };

/**
 * POST blast: sends a link to the next members of a selection (keyset cursor, at most BLAST_BATCH_MAX per request, one after another).
 * linkKind SHARED: the one S-MART link. linkKind SECURE: per member a personal secure link is issued (no login, token), sent, its delivery
 * recorded, and revoked again when sending failed; a member the secure link service refuses is skipped with its reason.
 * The browser drives the run batch by batch, so a run can be stopped at any time and nothing keeps sending in the background.
 * Guards: list capabilities + deployment allow-list (+ ISSUE_LINK operator policy for SECURE), CSRF (route), per-user throttle, the mode the admin
 * previewed, a member sent within 24 h is skipped unless `resend`, test mode restricts recipients. Audited per member without phone, name or text.
 */
export async function sendWajibBlastBatch(ports: WajibLinkPorts, actor: WajibLinkActor, body: unknown, link: string, secure?: SecureAccess): Promise<BlastBatch> {
  if (!canList(actor)) return denied(ports, actor, 'blast');
  const blast = ports.blast;
  if (!blast) throw new KosipaError('BLAST_UNAVAILABLE');
  if (!blast.mayBlast(actor.userId)) return denied(ports, actor, 'blast');
  const b = (body ?? {}) as Record<string, unknown>;
  const kind: BlastLinkKind | null = b.linkKind === undefined || b.linkKind === 'SHARED' ? 'SHARED' : b.linkKind === 'SECURE' ? 'SECURE' : null;
  const selection = parseSelection(b.selection);
  const cursor = Number(b.cursor ?? 0), limit = Number(b.limit ?? BLAST_BATCH_MAX);
  if (!kind || !selection || !Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > BLAST_BATCH_MAX
    || (kind === 'SHARED' && (typeof b.text !== 'string' || validateTemplate(b.text))) || (b.mode !== 'TEMPLATE' && b.mode !== 'MESSAGE')) throw new KosipaError('FILTER_INVALID');
  if (kind === 'SHARED' && blast.secureOnly) throw new KosipaError('BLAST_TEMPLATE_UNSUPPORTED');
  let issuer: SecureLinkIssuer | null = null;
  if (kind === 'SECURE') {
    if (!secure || 'unavailable' in secure) { if (secure?.unavailable === 'NOT_ALLOWED') return denied(ports, actor, 'blast_secure'); throw new KosipaError('BLAST_SECURE_UNAVAILABLE'); }
    issuer = secure.issuer;
  }
  const resend = b.resend === true;
  const gate = blast.throttle?.consume(actor.userId);
  if (gate && !gate.allowed) throw new KosipaError('BLAST_RATE_LIMITED');

  let info: GatewayInfo;
  try { info = await blast.gateway.describe(); } catch { throw new KosipaError('BLAST_GATEWAY_UNAVAILABLE'); }
  const plan = issuer ? resolveSecurePlan(info.secureTemplate ?? null, issuer.linkPrefix) : resolveBlastPlan(info.template, link);
  if (plan.mode === null) throw new KosipaError('BLAST_TEMPLATE_UNSUPPORTED');
  if (plan.mode !== b.mode) throw new KosipaError('BLAST_MODE_CHANGED');   // the template was approved (or withdrawn) after the admin's preview
  const shared = !issuer ? plan as Extract<ReturnType<typeof resolveBlastPlan>, { mode: BlastMode }> : null;
  const deadline = shared?.needsDeadline ? blastDeadlineLabel(b.deadline, ports.now()) : null;
  if (shared?.needsDeadline && !deadline) throw new KosipaError('BLAST_DEADLINE_INVALID');

  let left = await linksLeft(ports);
  if (left === null) throw new KosipaError('BLAST_QUOTA_UNKNOWN');

  const rows = await ports.reader.batch(selection, cursor, limit);
  const recent = !resend && ports.status ? await ports.status.lastOutcomes(rows.map((r) => r.id)).catch(() => new Map()) : new Map();
  const text = shared ? blastMessageBody(b.text as string) : '';
  const sleep = blast.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const results: BlastResult[] = [];
  let last = cursor, halted: string | null = null, sentAny = false;
  const linkTag = issuer ? { link: 'secure' } : {};
  const audit = (action: 'sent' | 'queued' | 'failed' | 'skipped', memberId: number, detail: Record<string, unknown>) => ports.audit.append({ actorUserId: actor.userId,
    action: `kosipa.wajib_link.${action}`, subjectType: 'member', subjectId: `member:${memberId}`, outcome: action === 'failed' ? 'failed' : 'success',
    requestId: actor.requestId, detail: sanitizeAuditDetail({ channel: blast.channel ?? 'api_co_id', ...linkTag, ...detail }) ?? undefined, occurredAt: ports.now() });

  for (const r of rows) {
    last = r.id;
    const base = { id: r.id, name: r.name, masked: maskNik(r.nik) };
    const wa = whatsappStatus(r.phone), phone = normalizeIndonesianMobile(r.phone);
    if (wa !== 'VALID' || !phone) { results.push({ ...base, outcome: 'SKIPPED', reason: wa === 'VALID' ? 'INVALID' : wa }); await audit('skipped', r.id, { reason: wa === 'VALID' ? 'INVALID' : wa }); continue; }
    const prev = recent.get(r.id);
    if ((prev?.outcome === 'SENT' || prev?.outcome === 'QUEUED') && ports.now().getTime() - Date.parse(prev.at) < BLAST_RESEND_WINDOW_MS) { results.push({ ...base, outcome: 'SKIPPED', reason: 'RECENT' }); continue; }
    // A campaign runs over several days: a member whose personal link still works is not sent (and does not lose it to) a new one.
    if (issuer && (prev?.outcome === 'SENT' || prev?.outcome === 'QUEUED') && ports.now().getTime() - Date.parse(prev.at) < WAJIB_LINK_DAYS * 24 * 60 * 60 * 1000) { results.push({ ...base, outcome: 'SKIPPED', reason: 'LINK_ACTIVE' }); continue; }
    if (blast.testRecipients && !blast.testRecipients.has(phone)) { results.push({ ...base, outcome: 'SKIPPED', reason: 'NOT_TEST_RECIPIENT' }); continue; }
    if (left !== undefined && left <= 0) { halted = 'DAILY_LINK_LIMIT'; break; }   // this member was not touched

    if (blast.gateway.prepare) {
      try { await blast.gateway.prepare({ to: phone, name: templateParam(r.name) || 'Anggota' }); }
      catch (error) {
        const code = error instanceof BlastGatewayError ? error.code : 'UNREACHABLE';
        if (!(error instanceof BlastGatewayError) || error.fatal) { results.push({ ...base, outcome: 'FAILED', reason: code }); await audit('failed', r.id, { code }); halted = code; break; }
        results.push({ ...base, outcome: 'SKIPPED', reason: code }); await audit('skipped', r.id, { reason: code }); continue;
      }
    }

    // Personal link first (a refused member is skipped before anything is sent).
    let personal: { linkRef: string; url: string; expiresAt: number } | null = null;
    if (issuer) {
      try { personal = await issuer.issue(r.id); }
      catch (error) {
        const code = error instanceof SecureLinkRefused ? error.code : 'SECURE_LINK_UNAVAILABLE';
        if (!(error instanceof SecureLinkRefused) || error.fatal) { results.push({ ...base, outcome: 'FAILED', reason: code }); await audit('failed', r.id, { code }); halted = code; break; }
        results.push({ ...base, outcome: 'SKIPPED', reason: code }); await audit('skipped', r.id, { reason: code }); continue;
      }
    }
    if (sentAny && blast.pauseMs) await sleep(blast.pauseMs);
    sentAny = true;
    const name = templateParam(r.name) || 'Anggota';
    let message: BlastMessage;
    if (personal) {
      const expires = wibDateTimeLabel(personal.expiresAt);
      const t = plan.template;
      message = plan.mode === 'TEMPLATE' && t
        ? { to: phone, kind: 'TEMPLATE', name: t.name, language: t.language,
          bodyParams: t.buttonUrl ? [name, expires].slice(0, templateVariables(t.body).length) : [name, expires, personal.url],
          buttonParam: t.buttonUrl ? (urlButtonParameter(t.buttonUrl, personal.url) as { ok: true; parameter: string | null }).parameter : null }
        : { to: phone, kind: 'MESSAGE', body: secureMessageBody(r.name, expires), buttonText: BLAST_BUTTON_TEXT, url: personal.url };
    } else {
      message = plan.mode === 'TEMPLATE'
        ? { to: phone, kind: 'TEMPLATE', name: plan.template!.name, language: plan.template!.language,
          bodyParams: [name, ...(deadline ? [deadline] : [])].slice(0, templateVariables(plan.template!.body).length), buttonParam: shared!.buttonParam }
        : { to: phone, kind: 'MESSAGE', body: text, buttonText: BLAST_BUTTON_TEXT, url: link };
    }
    try {
      const { messageId, queued } = await blast.gateway.send(message);
      const ref = messageId.replace(/[^\w.:-]/g, '').slice(0, 64) || null;
      const outcome = queued ? 'QUEUED' : 'SENT';
      if (left !== undefined) left -= 1;
      results.push({ ...base, outcome });
      if (personal) await issuer!.delivered(personal.linkRef, outcome, ref, null).catch(() => undefined);
      await audit(queued ? 'queued' : 'sent', r.id, { mode: plan.mode.toLowerCase(), ref });
    } catch (error) {
      const code = error instanceof BlastGatewayError ? error.code : 'UNREACHABLE';
      results.push({ ...base, outcome: 'FAILED', reason: code });
      if (personal) {
        await issuer!.delivered(personal.linkRef, 'FAILED', null, code).catch(() => undefined);
        await issuer!.revoke(personal.linkRef, `Kirim WhatsApp gagal (${code})`).catch(() => undefined);   // no unsent active token is left behind
      }
      await audit('failed', r.id, { mode: plan.mode.toLowerCase(), code });
      if (!(error instanceof BlastGatewayError) || error.fatal) { halted = code; break; }
    }
  }
  return { results, cursor: last, done: !halted && rows.length < limit, halted };
}
