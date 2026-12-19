import { BlastGatewayError, type BlastMessage, type BlastTemplateInfo, type WhatsAppBlastGateway } from '@koperasi/application/kosipa/wajib-link';

/**
 * WhatsApp blast for "Link Simpanan Wajib" straight to the Meta WhatsApp Cloud API (graph.facebook.com), the same channel the secure link
 * uses (public-savings/production/whatsapp.ts), here for the number connected through api.co.id. Selected with KOSIPA_WA_BLAST_PROVIDER=meta.
 *
 *   META_WA_ACCESS_TOKEN=EAA...            System User token with whatsapp_business_messaging (+ whatsapp_business_management for templates)
 *   META_WA_PHONE_NUMBER_ID=1495690540294522   +62 819-7643-968 "Koperasi Suzuki TB2"
 *   META_WA_WABA_ID=1538971244762611
 *   META_WA_TEMPLATE=kkisi_kenaikan_simpanan_wajib   META_WA_TEMPLATE_LANG=id   META_WA_API_VERSION=v21.0   (defaults)
 *   META_WA_SECURE_TEMPLATE=kkisi_link_pribadi_simpanan_wajib   personal link with a dynamic URL button
 *   Alternatives: share_link_limit_simpanan_wajib_v2 and share_link_limit_simpanan_wajib_v3 have the full URL in body {{3}} and no button.
 *
 * The 24-hour window is Meta's: a member who wrote to the number can receive a free-form message even when api.co.id did not record the chat.
 * Meta accepts a message (returns a wamid) before delivery; a later failure (e.g. 131047 outside the window) arrives only by webhook.
 */
type Env = Record<string, string | undefined>;
export type MetaBlastConfig = { accessToken: string; phoneNumberId: string; wabaId: string; templateName: string; secureTemplateName: string; templateLanguage: string; apiVersion: string };

export function metaBlastConfig(env: Env = process.env): MetaBlastConfig | null {
  if (env.KOSIPA_WA_BLAST_ENABLED !== 'true' || env.KOSIPA_WA_BLAST_PROVIDER !== 'meta') return null;
  const c = {
    accessToken: (env.META_WA_ACCESS_TOKEN ?? '').trim(), phoneNumberId: (env.META_WA_PHONE_NUMBER_ID ?? '').trim(), wabaId: (env.META_WA_WABA_ID ?? '').trim(),
    templateName: (env.META_WA_TEMPLATE ?? 'kkisi_kenaikan_simpanan_wajib').trim(), secureTemplateName: (env.META_WA_SECURE_TEMPLATE ?? 'kkisi_link_pribadi_simpanan_wajib').trim(), templateLanguage: (env.META_WA_TEMPLATE_LANG ?? 'id').trim(),
    apiVersion: (env.META_WA_API_VERSION ?? 'v21.0').trim(),
  };
  if (!/^[A-Za-z0-9_-]{20,1024}$/.test(c.accessToken) || !/^\d{5,20}$/.test(c.phoneNumberId) || !/^\d{5,20}$/.test(c.wabaId)
    || !/^[a-z0-9_]{1,512}$/.test(c.templateName) || !/^[a-z0-9_]{1,512}$/.test(c.secureTemplateName) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(c.templateLanguage) || !/^v\d{1,2}\.\d$/.test(c.apiVersion)) return null;
  return c;
}

/** The exact JSON body of POST /{phone-number-id}/messages (exported for tests and the owner's review). */
export function metaPayload(m: BlastMessage): Record<string, unknown> {
  if (!/^628\d{8,11}$/.test(m.to)) throw new BlastGatewayError('RECIPIENT_INVALID');
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: m.to };
  if (m.kind === 'TEMPLATE') {
    const components: Record<string, unknown>[] = [];
    if (m.bodyParams.length) components.push({ type: 'body', parameters: m.bodyParams.map((text) => ({ type: 'text', text })) });
    if (m.buttonParam) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: m.buttonParam }] });
    return { ...base, type: 'template', template: { name: m.name, language: { code: m.language }, components } };
  }
  return { ...base, type: 'interactive', interactive: { type: 'cta_url', body: { text: m.body.slice(0, 1024) },
    action: { name: 'cta_url', parameters: { display_text: m.buttonText.slice(0, 20), url: m.url } } } };
}

type Component = { type?: string; format?: string; text?: string; buttons?: { type?: string; text?: string; url?: string }[] };
/** A Graph message_templates entry -> the shape the blast plan reads. */
export function metaTemplateInfo(raw: { name?: unknown; language?: unknown; status?: unknown; category?: unknown; components?: unknown }): BlastTemplateInfo | null {
  if (typeof raw.name !== 'string') return null;
  const comps = Array.isArray(raw.components) ? raw.components as Component[] : [];
  const find = (t: string) => comps.find((c) => String(c.type).toUpperCase() === t);
  const header = find('HEADER'), body = find('BODY');
  const url = find('BUTTONS')?.buttons?.find((b) => String(b.type).toUpperCase() === 'URL');
  return { name: raw.name, language: typeof raw.language === 'string' ? raw.language : 'id', status: String(raw.status ?? 'UNKNOWN').toUpperCase(),
    category: typeof raw.category === 'string' ? raw.category : null, header: header && String(header.format).toUpperCase() === 'TEXT' ? header.text ?? null : null,
    body: body?.text ?? '', buttonText: url?.text ?? null, buttonUrl: url?.url ?? null };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type GraphError = { error?: { code?: number; error_subcode?: number } };
/** Token invalid/expired (190), permission (10, 200), rate or spam limits (4, 80007, 130429, 131048, 131056), missing template translation (132001) and outages stop the run. */
const FATAL_CODES = new Set([190, 10, 200, 4, 80007, 130429, 131048, 131056, 132001]);
function graphError(status: number, data: GraphError | null): BlastGatewayError {
  const code = data?.error?.code;
  if (typeof code !== 'number') return new BlastGatewayError(`HTTP_${status}`, status === 401 || status === 403 || status === 429 || status >= 500);
  return new BlastGatewayError(`META_${code}`, FATAL_CODES.has(code) || status >= 500);
}

export function createMetaBlastGateway(config: MetaBlastConfig, fetchImpl: Fetch = globalThis.fetch as unknown as Fetch, opts: { timeoutMs?: number; cacheMs?: number; now?: () => number } = {}): WhatsAppBlastGateway {
  const timeoutMs = opts.timeoutMs ?? 10_000, cacheMs = opts.cacheMs ?? 60_000, now = opts.now ?? Date.now;
  const graph = `https://graph.facebook.com/${config.apiVersion}`;
  let cached: { at: number; value: { sender: string; template: BlastTemplateInfo | null; secureTemplate: BlastTemplateInfo | null } } | null = null;

  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${graph}${path}`, { method, signal: controller.signal,
        headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
    } catch {
      throw new BlastGatewayError(controller.signal.aborted ? 'TIMEOUT' : 'UNREACHABLE', true);
    } finally { clearTimeout(timer); }
  }

  return {
    async describe() {
      if (cached && now() - cached.at < cacheMs) return cached.value;
      const phone = await call('GET', `/${config.phoneNumberId}?fields=display_phone_number,verified_name`);
      if (!phone.ok) throw graphError(phone.status, phone.data as GraphError);
      const tpl = await call('GET', `/${config.wabaId}/message_templates?fields=name,status,category,language,components&limit=200`);
      if (!tpl.ok) throw graphError(tpl.status, tpl.data as GraphError);
      const list = Array.isArray((tpl.data as { data?: unknown })?.data) ? (tpl.data as { data: Record<string, unknown>[] }).data : [];
      const pick = (name: string) => { const raw = list.find((t) => t.name === name && t.language === config.templateLanguage); return raw ? metaTemplateInfo(raw) : null; };
      const display = (phone.data as { display_phone_number?: unknown })?.display_phone_number;
      const value = { sender: typeof display === 'string' ? display : config.phoneNumberId, template: pick(config.templateName), secureTemplate: pick(config.secureTemplateName) };
      cached = { at: now(), value };
      return value;
    },
    async send(message) {
      const r = await call('POST', `/${config.phoneNumberId}/messages`, metaPayload(message));
      const id = (r.data as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
      if (!r.ok || typeof id !== 'string') {
        const error = graphError(r.status, r.data as GraphError);
        if (error.code === 'META_132001') cached = null;
        throw error;
      }
      return { messageId: id };
    },
  };
}
