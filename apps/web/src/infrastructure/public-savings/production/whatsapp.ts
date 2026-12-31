import type { WhatsAppConfig } from './config.ts';

/**
 * WhatsApp Cloud API (Meta) sender for the two approved templates of the secure link (spec 22 §7):
 *   link template: body {{1}} member name, {{2}} expiry; URL button with the token as the dynamic suffix;
 *   OTP template (authentication): body {{1}} code; copy-code button carrying the same code.
 * No retries here. The caller records each attempt and invalidates failed OTPs. Errors carry codes only, never the token or code.
 */
export class WhatsAppDeliveryError extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; this.name = 'WhatsAppDeliveryError'; } }

/** Indonesian mobile number (m_anggota.no_telp, free text) -> E.164 digits without '+', e.g. 6281234567890; null when not a mobile number. */
export function normalizeIndonesianMobile(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[\s().-]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  else if (digits.startsWith('8')) digits = '62' + digits;
  return /^628\d{8,11}$/.test(digits) ? digits : null;
}

/** +62 812-****-7890 style: enough for the member to recognise the number, not enough to reuse it. */
export function maskMobile(e164: string): string {
  return `+62 ${e164.slice(2, 5)}-****-${e164.slice(-4)}`;
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
export type TemplateMessage =
  | { kind: 'LINK'; to: string; memberName: string; expiresLabel: string; expiresAt: number; token: string; url: string }
  | { kind: 'OTP'; to: string; memberName: string; code: string; expiresAt: number; challengeRef: string };

/** The exact JSON body sent to the Cloud API (exported for tests and for the owner's template review). */
export function templatePayload(config: WhatsAppConfig, message: TemplateMessage): Record<string, unknown> {
  if (!/^628\d{8,11}$/.test(message.to)) throw new WhatsAppDeliveryError('RECIPIENT_INVALID');
  const text = (value: string) => ({ type: 'text', text: value });
  const components = message.kind === 'LINK'
    ? (() => {
      if (!/^[A-Za-z0-9_-]{43}$/.test(message.token)) throw new WhatsAppDeliveryError('MESSAGE_INVALID');
      const name = message.memberName.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) || 'Anggota';
      return [{ type: 'body', parameters: [text(name), text(message.expiresLabel.slice(0, 60))] }, { type: 'button', sub_type: 'url', index: '0', parameters: [text(message.token)] }];
    })()
    : (() => {
      if (!/^\d{6}$/.test(message.code)) throw new WhatsAppDeliveryError('MESSAGE_INVALID');
      return [{ type: 'body', parameters: [text(message.code)] }, { type: 'button', sub_type: 'url', index: '0', parameters: [text(message.code)] }];
    })();
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: message.to, type: 'template',
    template: { name: message.kind === 'LINK' ? config.linkTemplate : config.otpTemplate ?? (() => { throw new WhatsAppDeliveryError('OTP_TEMPLATE_UNCONFIGURED'); })(), language: { code: config.language }, components } };
}

export function createWhatsAppSender(config: WhatsAppConfig, fetchImpl: Fetch = globalThis.fetch as unknown as Fetch, timeoutMs = 8000) {
  return {
    /** Returns the WhatsApp message id (wamid). Acceptance by Meta is not delivery to the handset. */
    async send(message: TemplateMessage): Promise<string> {
      const body = JSON.stringify(templatePayload(config, message));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
          method: 'POST', headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' }, body, signal: controller.signal,
        });
        const data = await response.json().catch(() => null) as { messages?: { id?: string }[]; error?: { code?: number } } | null;
        const id = data?.messages?.[0]?.id;
        if (!response.ok || typeof id !== 'string') throw new WhatsAppDeliveryError(data?.error?.code ? `META_${data.error.code}` : `HTTP_${response.status}`);
        return id.slice(0, 128);
      } catch (error) {
        throw error instanceof WhatsAppDeliveryError ? error : new WhatsAppDeliveryError(controller.signal.aborted ? 'TIMEOUT' : 'UNREACHABLE');
      } finally { clearTimeout(timer); }
    },
  };
}
