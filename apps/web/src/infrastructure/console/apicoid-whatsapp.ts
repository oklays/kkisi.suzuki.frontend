import { WindowThrottle } from '@koperasi/application/kosipa/report-export';
import { BLAST_DAILY_LINK_MAX } from '@koperasi/domain/kosipa/wajib-link';
import { createMetaBlastGateway, metaBlastConfig } from './meta-whatsapp-blast.ts';
import { createOctopushBlastGateway, octopushBlastConfig } from './octopush-whatsapp-blast.ts';
import { BlastGatewayError, type BlastMessage, type BlastTemplateInfo, type WajibBlastPorts, type WhatsAppBlastGateway } from '@koperasi/application/kosipa/wajib-link';

/**
 * WhatsApp blast for "Link Simpanan Wajib" through the api.co.id Chat Gateway (https://chat.api.co.id, Bearer API key).
 * Endpoints used (docs/api.co.id Postman collection): GET /phone-numbers (sender id), GET /templates (status of the configured template),
 * POST /messages/send (template or interactive cta_url). The API key stays in the server env; errors carry codes only, never the key,
 * a phone number or the message text.
 *
 * Env (all fail closed: anything missing or malformed = blast unavailable):
 *   KOSIPA_WA_BLAST_ENABLED=true
 *   KOSIPA_WA_BLAST_PROVIDER=apicoid | meta | octopush   default apicoid; meta = straight to the Cloud API (meta-whatsapp-blast.ts);
 *                                                  octopush = Octopush WA gateway, personal links only (octopush-whatsapp-blast.ts)
 *   APICOID_API_KEY=apic_...                       Developers -> API Keys
 *   APICOID_WA_SENDER=628197643968                 sender number (must be connected in api.co.id)
 *   APICOID_WAJIB_TEMPLATE=kkisi_kenaikan_simpanan_wajib   APICOID_WAJIB_TEMPLATE_LANG=id
 *   APICOID_BASE_URL=https://chat.api.co.id        optional
 *   KOSIPA_WA_BLAST_USER_IDS=12,34                 optional allow-list of console user ids (unset = every user who can list members)
 *   KOSIPA_WA_BLAST_TEST_RECIPIENTS=6281...,6285... required outside production only. Production uses the selected members' numbers.
 */
type Env = Record<string, string | undefined>;
export type ApiCoIdConfig = { baseUrl: string; apiKey: string; sender: string; templateName: string; secureTemplateName?: string; templateLanguage: string };
export type BlastPolicy = { allowedUserIds: ReadonlySet<number> | null; testRecipients: ReadonlySet<string> | null };

const PHONE = /^628\d{8,11}$/;
function idList(raw: string | undefined): ReadonlySet<number> | null | false {
  if (raw === undefined || !raw.trim()) return null;
  const parts = raw.split(',').map((p) => p.trim());
  return parts.length <= 50 && parts.every((p) => /^[1-9]\d{0,9}$/.test(p)) ? new Set(parts.map(Number)) : false;
}
function phoneList(raw: string | undefined): ReadonlySet<string> | null | false {
  if (raw === undefined || !raw.trim()) return null;
  const parts = raw.split(',').map((p) => p.trim().replace(/^\+/, ''));
  return parts.length <= 20 && parts.every((p) => PHONE.test(p)) ? new Set(parts) : false;
}

export function apiCoIdConfig(env: Env = process.env): ApiCoIdConfig | null {
  if (env.KOSIPA_WA_BLAST_ENABLED !== 'true' || (env.KOSIPA_WA_BLAST_PROVIDER ?? 'apicoid') !== 'apicoid') return null;
  const apiKey = env.APICOID_API_KEY?.trim() ?? '', sender = (env.APICOID_WA_SENDER ?? '').trim().replace(/^\+/, '');
  const templateName = (env.APICOID_WAJIB_TEMPLATE ?? 'kkisi_kenaikan_simpanan_wajib').trim(), templateLanguage = (env.APICOID_WAJIB_TEMPLATE_LANG ?? 'id').trim();
  let base: URL;
  try { base = new URL(env.APICOID_BASE_URL?.trim() || 'https://chat.api.co.id'); } catch { return null; }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return null;
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(apiKey) || !PHONE.test(sender) || !/^[a-z0-9_]{1,512}$/.test(templateName) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(templateLanguage)) return null;
  const secureTemplateName = (env.APICOID_SECURE_TEMPLATE ?? 'kkisi_link_pribadi_simpanan_wajib').trim();
  if (!/^[a-z0-9_]{1,512}$/.test(secureTemplateName)) return null;
  return { baseUrl: base.origin, apiKey, sender, templateName, secureTemplateName, templateLanguage };
}

/** An invalid operator list disables sending everywhere. Only non-production deployments use test recipients. */
export function blastPolicy(env: Env = process.env): BlastPolicy | null {
  const allowedUserIds = idList(env.KOSIPA_WA_BLAST_USER_IDS);
  if (allowedUserIds === false) return null;
  if (env.APP_ENV === 'production') return { allowedUserIds, testRecipients: null };
  const testRecipients = phoneList(env.KOSIPA_WA_BLAST_TEST_RECIPIENTS);
  return testRecipients ? { allowedUserIds, testRecipients } : null;
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type Envelope = { success?: boolean; data?: unknown; error?: unknown; message?: unknown };
const CODE = /^[A-Za-z0-9_.-]{1,48}$/;
/** A short, safe error code from the gateway's answer: its own code when it looks like one, else the HTTP status. */
function errorCode(status: number, body: Envelope | null): string {
  const e = body?.error;
  const own = typeof e === 'string' ? e : e && typeof e === 'object' ? (e as Record<string, unknown>).code : undefined;
  if ((typeof own === 'string' && CODE.test(own)) || typeof own === 'number') return `APICOID_${String(own).toUpperCase()}`;
  return `HTTP_${status}`;
}
const fatalStatus = (status: number) => status === 401 || status === 403 || status === 429 || status >= 500;

/** The exact JSON body of POST /messages/send (exported for tests and for the owner's review). */
export function sendPayload(phoneId: string, m: BlastMessage): Record<string, unknown> {
  if (!PHONE.test(m.to)) throw new BlastGatewayError('RECIPIENT_INVALID');
  const base = { phone_number: m.to, channel: 'whatsapp', whatsapp_phone_number_id: phoneId };
  if (m.kind === 'TEMPLATE') {
    const components: Record<string, unknown>[] = [];
    if (m.bodyParams.length) components.push({ type: 'body', parameters: m.bodyParams.map((text) => ({ type: 'text', text })) });
    if (m.buttonParam) components.push({ type: 'button', sub_type: 'url', index: 0, parameters: [{ type: 'text', text: m.buttonParam }] });
    return { ...base, message_type: 'template', template: { name: m.name, language: { code: m.language }, components } };
  }
  return { ...base, message_type: 'interactive', interactive: { type: 'cta_url', body: { text: m.body.slice(0, 1024) },
    action: { name: 'cta_url', parameters: { display_text: m.buttonText.slice(0, 20), url: m.url } } } };
}

type RawTemplate = { template_name?: unknown; language?: unknown; status?: unknown; category?: unknown; content?: unknown; header_type?: unknown; header_content?: unknown; buttons?: unknown };
const str = (v: unknown) => (typeof v === 'string' ? v : null);
export function toTemplateInfo(raw: RawTemplate): BlastTemplateInfo | null {
  const name = str(raw.template_name), body = str(raw.content);
  if (!name || body === null) return null;
  const buttons = Array.isArray(raw.buttons) ? raw.buttons as Record<string, unknown>[] : [];
  const url = buttons.find((b) => String(b?.type).toUpperCase() === 'URL');
  return { name, language: str(raw.language) ?? 'id', status: (str(raw.status) ?? 'UNKNOWN').toUpperCase(), category: str(raw.category),
    header: String(raw.header_type ?? '').toUpperCase() === 'TEXT' ? str(raw.header_content) : null, body, buttonText: url ? str(url.text) : null, buttonUrl: url ? str(url.url) : null };
}

const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');
const display = (e164: string) => `+62 ${e164.slice(2, 5)}-${e164.slice(5, 9)}-${e164.slice(9)}`;

export function createApiCoIdGateway(config: ApiCoIdConfig, fetchImpl: Fetch = globalThis.fetch as unknown as Fetch, opts: { timeoutMs?: number; cacheMs?: number; now?: () => number } = {}): WhatsAppBlastGateway {
  const timeoutMs = opts.timeoutMs ?? 10_000, cacheMs = opts.cacheMs ?? 60_000, now = opts.now ?? Date.now;
  let phoneId: string | null = null;
  let cached: { at: number; value: { sender: string; template: BlastTemplateInfo | null; secureTemplate: BlastTemplateInfo | null } } | null = null;

  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: Envelope | null; ok: boolean }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${config.baseUrl}/api/v1/public${path}`, { method, signal: controller.signal,
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const data = await r.json().catch(() => null) as Envelope | null;
      return { status: r.status, data, ok: r.ok && data?.success !== false };
    } catch {
      throw new BlastGatewayError(controller.signal.aborted ? 'TIMEOUT' : 'UNREACHABLE', true);
    } finally { clearTimeout(timer); }
  }

  /** The gateway's id of the sender number (Postman: whatsapp_phone_number_id = phone-numbers[].id); it must be connected. */
  async function senderId(): Promise<string> {
    if (phoneId) return phoneId;
    const r = await call('GET', '/phone-numbers');
    if (!r.ok) throw new BlastGatewayError(errorCode(r.status, r.data), true);
    const list = Array.isArray(r.data?.data) ? r.data!.data as Record<string, unknown>[] : [];
    const hit = list.find((p) => digits(p.display_phone_number) === config.sender);
    if (!hit || typeof hit.id !== 'string' || hit.connection_status !== 'connected') throw new BlastGatewayError('SENDER_NOT_CONNECTED', true);
    phoneId = hit.id;
    return phoneId;
  }

  return {
    async describe() {
      if (cached && now() - cached.at < cacheMs) return cached.value;
      await senderId();
      const r = await call('GET', '/templates?limit=100');
      if (!r.ok) throw new BlastGatewayError(errorCode(r.status, r.data), true);
      const list = Array.isArray(r.data?.data) ? r.data!.data as RawTemplate[] : [];
      const pick = (name: string | undefined) => { const raw = name ? list.find((t) => t.template_name === name && (t.language ?? 'id') === config.templateLanguage) : undefined; return raw ? toTemplateInfo(raw) : null; };
      const value = { sender: display(config.sender), template: pick(config.templateName), secureTemplate: pick(config.secureTemplateName) };
      cached = { at: now(), value };
      return value;
    },
    async send(message) {
      const payload = sendPayload(await senderId(), message);
      const r = await call('POST', '/messages/send', payload);
      const id = (r.data?.data as Record<string, unknown> | undefined)?.message_id;
      if (!r.ok || (typeof id !== 'string' && typeof id !== 'number')) throw new BlastGatewayError(errorCode(r.status, r.data), fatalStatus(r.status));
      return { messageId: String(id) };
    },
  };
}

/** 60 blast requests (= up to 600 messages) per user per 10 minutes, per process: bounds accidental loops. */
export const blastThrottle = new WindowThrottle(60, 10 * 60 * 1000);
let singleton: { key: string; gateway: WhatsAppBlastGateway } | null = null;

/** Blast ports from the env, or null when the feature is off or misconfigured. One gateway per process (it caches sender and template). */
export function wajibBlastPorts(env: Env = process.env): WajibBlastPorts | null {
  const policy = blastPolicy(env);
  if (!policy) return null;
  const octopush = octopushBlastConfig(env), meta = metaBlastConfig(env), apicoid = apiCoIdConfig(env);
  if (!octopush && !meta && !apicoid) return null;
  const key = JSON.stringify(octopush ?? meta ?? apicoid);
  if (!singleton || singleton.key !== key) singleton = { key, gateway: octopush ? createOctopushBlastGateway(octopush) : meta ? createMetaBlastGateway(meta) : createApiCoIdGateway(apicoid!) };
  return {
    gateway: singleton.gateway,
    channel: octopush ? 'octopush' : meta ? 'meta' : 'api_co_id',
    ...(octopush ? { secureOnly: true, dailyLinkMax: BLAST_DAILY_LINK_MAX } : {}),
    mayBlast: (userId) => policy.allowedUserIds === null || policy.allowedUserIds.has(userId),
    testRecipients: policy.testRecipients,
    throttle: blastThrottle,
    pauseMs: 400,
  };
}
