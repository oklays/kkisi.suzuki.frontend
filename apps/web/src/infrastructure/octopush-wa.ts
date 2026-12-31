import { BlastGatewayError } from '@koperasi/application/kosipa/wajib-link';

/**
 * Client of Octopush WA (self-hosted WhatsApp gateway), shared by the console blast and the production secure link (link + OTP).
 *
 *   OWA_URL=https://wa.example.org           http is accepted only for localhost / 127.0.0.1
 *   OWA_API_KEY=owa_...                      scopes: send messages, write contacts and consent
 *   OWA_SENDER_ID=<uuid>                     sender (GET /api/v1/sessions in Octopush WA)
 *
 * It NEVER records consent: a member needs an active "service" consent in Octopush WA. Errors carry codes only, never provider text,
 * a phone number, a link or a code.
 */
type Env = Record<string, string | undefined>;
export type OctopushConnection = { baseUrl: string; apiKey: string; senderId: string };
export type OctopushField = 'OWA_URL' | 'OWA_API_KEY' | 'OWA_SENDER_ID';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE = /^628\d{8,11}$/;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** The connection, or the first setting that is missing or malformed. */
export function octopushConnection(env: Env): OctopushConnection | { invalid: OctopushField } {
  const apiKey = (env.OWA_API_KEY ?? '').trim(), senderId = (env.OWA_SENDER_ID ?? '').trim();
  let url: URL;
  try { url = new URL((env.OWA_URL ?? '').trim()); } catch { return { invalid: 'OWA_URL' }; }
  const loopback = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return { invalid: 'OWA_URL' };
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return { invalid: 'OWA_URL' };
  if (!/^owa_[A-Za-z0-9_-]{20,200}$/.test(apiKey)) return { invalid: 'OWA_API_KEY' };
  if (!UUID.test(senderId)) return { invalid: 'OWA_SENDER_ID' };
  return { baseUrl: url.origin, apiKey, senderId };
}

export type OctopushFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal; redirect?: 'error' }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type Reply = { ok: boolean; status: number; data: Record<string, unknown> | null };
/** Refusals that concern one member only; everything else (key, sender, content, limits, outage) is fatal for a run. */
const MEMBER_CODES = new Set(['CONSENT_REQUIRED', 'RECIPIENT_SUPPRESSED', 'IDEMPOTENCY_CONFLICT']);
function refusal(reply: Reply, memberCodes: ReadonlySet<string> = MEMBER_CODES): BlastGatewayError {
  const code = (reply.data?.error as { code?: unknown } | undefined)?.code;
  if (typeof code !== 'string' || !/^[A-Z_]{1,40}$/.test(code)) return new BlastGatewayError(`HTTP_${reply.status}`, true);
  return new BlastGatewayError(`OWA_${code}`, !memberCodes.has(code));
}

export function createOctopushClient(connection: OctopushConnection, fetchImpl: OctopushFetch = globalThis.fetch as unknown as OctopushFetch, opts: { timeoutMs?: number } = {}) {
  const timeoutMs = opts.timeoutMs ?? 10_000;

  async function call(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${connection.baseUrl}/api/v1${path}`, { method: 'POST', signal: controller.signal, redirect: 'error',
        headers: { Authorization: `Bearer ${connection.apiKey}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) as Record<string, unknown> | null };
    } catch {
      throw new BlastGatewayError(controller.signal.aborted ? 'TIMEOUT' : 'UNREACHABLE', true);
    } finally { clearTimeout(timer); }
  }

  return {
    /** Saves the contact (this never grants consent) and refuses one who may not receive a "service" message. Returns the contact id. */
    async contact(to: string, name: string): Promise<string> {
      if (!PHONE.test(to)) throw new BlastGatewayError('RECIPIENT_INVALID');
      const reply = await call('/contacts', { phone: `+${to}`, display_name: name.slice(0, 100), tags: ['anggota'] });
      if (!reply.ok) throw refusal(reply, new Set(['INVALID_INPUT']));
      const { id, consents, suppressed } = reply.data ?? {};
      if (!isUuid(id) || !Array.isArray(consents) || !Array.isArray(suppressed)) throw new BlastGatewayError('OWA_BAD_RESPONSE', true);
      if (suppressed.some((s) => s === 'all' || s === 'service')) throw new BlastGatewayError('OWA_RECIPIENT_SUPPRESSED');
      if (!consents.includes('service')) throw new BlastGatewayError('OWA_CONSENT_REQUIRED');
      return id;
    },
    /** POST /api/v1/messages. Returns the message id; the message is QUEUED, not sent. */
    async queue(payload: Record<string, unknown>, idempotencyKey: string): Promise<string> {
      const post = () => call('/messages', payload, { 'Idempotency-Key': idempotencyKey });
      // A lost answer may still have queued the message: one repeat with the same key returns that same message instead of a second one.
      let reply = await post().catch(() => null);
      if (!reply || reply.status >= 500) reply = await post();
      if (!reply.ok) throw refusal(reply);
      const id = reply.data?.message_id;
      if (!isUuid(id)) throw new BlastGatewayError('OWA_BAD_RESPONSE', true);
      return id;
    },
  };
}
