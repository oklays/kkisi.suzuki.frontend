import { createHash } from 'node:crypto';
import { BlastGatewayError, type BlastMessage, type BlastTemplateInfo, type WhatsAppBlastGateway } from '@koperasi/application/kosipa/wajib-link';
import { createOctopushClient, isUuid, octopushConnection, type OctopushConnection, type OctopushFetch } from '../octopush-wa.ts';

/**
 * WhatsApp blast for "Link Simpanan Wajib" through Octopush WA (self-hosted gateway). Selected with KOSIPA_WA_BLAST_PROVIDER=octopush.
 * Personal secure links only: Octopush sends an approved content version with variables, so there is no free-form shared-link message.
 *
 * Env (server only; all fail closed: anything missing or malformed = blast unavailable):
 *   OWA_URL=https://wa.example.org           http is accepted only for localhost / 127.0.0.1
 *   OWA_API_KEY=owa_...                      scopes: send messages, write contacts and consent
 *   OWA_SENDER_ID=<uuid>                     sender (GET /api/v1/sessions in Octopush WA)
 *   OWA_CONTENT_ID=<uuid>                    approved "Pengajuan Kenaikan Simpanan Wajib v1"; a new version has a new id
 *
 * Variables: {{1}} member name, {{2}} link deadline without "WIB" (the content says it), {{3}} the full personal URL.
 *
 * Consent: this adapter NEVER records consent. A member needs an active "service" consent recorded in Octopush WA, for every sender
 * (a consent limited to one sender is not visible to the check below); otherwise the member is skipped before a link is issued.
 *
 * A 202 means QUEUED, not sent: Octopush sends within the sender's limits and drops a message still queued after 24 hours.
 */
type Env = Record<string, string | undefined>;
export type OctopushBlastConfig = OctopushConnection & { contentId: string };

const PHONE = /^628\d{8,11}$/;
const URL_MAX = 512;

export function octopushBlastConfig(env: Env = process.env): OctopushBlastConfig | null {
  if (env.KOSIPA_WA_BLAST_ENABLED !== 'true' || env.KOSIPA_WA_BLAST_PROVIDER !== 'octopush') return null;
  const connection = octopushConnection(env), contentId = (env.OWA_CONTENT_ID ?? '').trim();
  return 'invalid' in connection || !isUuid(contentId) ? null : { ...connection, contentId };
}

/**
 * The content text lives in Octopush WA and its API does not expose it, so this is only what the console preview shows: the three values,
 * not the wording. Whether the content is still approved is checked by Octopush on every send (CONTENT_NOT_APPROVED stops the run).
 */
export const OCTOPUSH_TEMPLATE: BlastTemplateInfo = Object.freeze({
  name: 'Pengajuan Kenaikan Simpanan Wajib v1', language: 'id', status: 'APPROVED', category: 'SERVICE', header: null,
  body: '(Susunan kalimat lengkap tersimpan di Octopush WA. Nilai yang diisikan:)\n\nNama: {{1}}\nBatas berlaku: {{2}} WIB\nLink pribadi:\n{{3}}',
  buttonText: null, buttonUrl: null, linkInBody: true,
});

/** The exact JSON body of POST /api/v1/messages (exported for tests and the owner's review). */
export function octopushPayload(config: OctopushBlastConfig, contactId: string, m: BlastMessage): Record<string, unknown> {
  if (!PHONE.test(m.to)) throw new BlastGatewayError('RECIPIENT_INVALID');
  if (m.kind !== 'TEMPLATE' || m.buttonParam !== null) throw new BlastGatewayError('OWA_MESSAGE_UNSUPPORTED', true);
  const [name, expires, url] = m.bodyParams;
  if (m.bodyParams.length !== 3 || !name || !expires || !url || url.length > URL_MAX) throw new BlastGatewayError('OWA_VARIABLES_INVALID', true);
  return { sender_id: config.senderId, contact_id: contactId, content_id: config.contentId, variables: { 1: name, 2: expires, 3: url } };
}

export function createOctopushBlastGateway(config: OctopushBlastConfig, fetchImpl?: OctopushFetch, opts: { timeoutMs?: number } = {}): WhatsAppBlastGateway {
  const client = createOctopushClient(config, fetchImpl, opts);
  /** Contacts resolved by prepare(), consumed by the send that follows. */
  const prepared = new Map<string, string>();

  return {
    async describe() {
      return { sender: 'yang terhubung di Octopush WA', template: null, secureTemplate: OCTOPUSH_TEMPLATE };
    },
    async prepare({ to, name }) {
      prepared.set(to, await client.contact(to, name));
    },
    async send(message) {
      const contactId = prepared.get(message.to) ?? await client.contact(message.to, message.kind === 'TEMPLATE' ? message.bodyParams[0] ?? '' : '');
      prepared.delete(message.to);
      const payload = octopushPayload(config, contactId, message);
      // One key per personal link (the URL is unique to it; hashed so the token is not stored as a key).
      const key = `wajib-${createHash('sha256').update((message as { bodyParams: string[] }).bodyParams[2]).digest('hex').slice(0, 40)}`;
      return { messageId: await client.queue(payload, key), queued: true };
    },
  };
}
