import { createHash } from 'node:crypto';
import { BlastGatewayError } from '@koperasi/application/kosipa/wajib-link';
import { templateParam, wibDateTimeLabel } from '@koperasi/domain/kosipa/wajib-link';
import { createOctopushClient, type OctopushConnection, type OctopushFetch } from '../../octopush-wa.ts';
import { WhatsAppDeliveryError, type TemplateMessage } from './whatsapp.ts';

/**
 * Octopush WA sender of the production secure link (PSS_WA_PROVIDER=octopush): the personal link and the OTP, each an approved content:
 *   link: {{1}} member name, {{2}} deadline "13 Januari 2027, 17.41", {{3}} the full personal URL;
 *   OTP:  {{1}} member name, {{2}} the 6-digit code, {{3}} expiry time "17.41".
 * Neither value carries "WIB": the contents say it. An OTP is queued with its own deadline, so Octopush sends it ahead of queued links and
 * drops it once the code is dead. Errors carry codes only.
 */
export type OctopushWaConfig = OctopushConnection & { linkContentId: string; otpContentId: string };

const LINK = /^https?:\/\/[^\s/]+\/simpanan-sukarela\?k=[A-Za-z0-9_-]{43}$/;
/** Octopush refuses a shorter deadline. */
const MIN_TTL_SECONDS = 30;

/** Content id, variables and idempotency key of a message (exported for tests). */
export function octopushMessage(config: OctopushWaConfig, message: TemplateMessage, now = Date.now()): { key: string; body: Record<string, unknown> } {
  const name = templateParam(message.memberName) || 'Anggota';
  if (message.kind === 'LINK') {
    if (!LINK.test(message.url) || message.url.length > 512) throw new WhatsAppDeliveryError('MESSAGE_INVALID');
    return { key: `wajib-${createHash('sha256').update(message.url).digest('hex').slice(0, 40)}`,
      body: { content_id: config.linkContentId, variables: { 1: name, 2: wibDateTimeLabel(message.expiresAt), 3: message.url } } };
  }
  const ttl = Math.floor((message.expiresAt - now) / 1000);
  if (!/^\d{6}$/.test(message.code) || !/^[0-9a-f]{32}$/.test(message.challengeRef) || !(ttl >= MIN_TTL_SECONDS)) throw new WhatsAppDeliveryError('MESSAGE_INVALID');
  return { key: `otp-wajib-${message.challengeRef}`,
    body: { content_id: config.otpContentId, variables: { 1: name, 2: message.code, 3: wibDateTimeLabel(message.expiresAt).slice(-5) }, expires_in_seconds: ttl } };
}

export function createOctopushSender(config: OctopushWaConfig, fetchImpl?: OctopushFetch, opts: { timeoutMs?: number; clock?: () => number } = {}) {
  const client = createOctopushClient(config, fetchImpl, { timeoutMs: opts.timeoutMs ?? 8000 });
  const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); } catch (error) {
      throw error instanceof WhatsAppDeliveryError ? error : new WhatsAppDeliveryError(error instanceof BlastGatewayError ? error.code : 'UNREACHABLE');
    }
  };
  return {
    queues: true as const,
    /** Refuses a member who may not be messaged (no consent, opted out) before a link is issued. */
    prepare: (to: string, memberName: string): Promise<void> => guarded(async () => { await client.contact(to, templateParam(memberName) || 'Anggota'); }),
    /** Returns the Octopush message id. QUEUED, not delivered. */
    send: (message: TemplateMessage): Promise<string> => guarded(async () => {
      const { key, body } = octopushMessage(config, message, (opts.clock ?? Date.now)());
      const contactId = await client.contact(message.to, templateParam(message.memberName) || 'Anggota');
      return client.queue({ sender_id: config.senderId, contact_id: contactId, ...body }, key);
    }),
  };
}
