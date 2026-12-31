import type { SmtpDeliveryConfig } from '../smtp-provider.ts';
import { isUuid, octopushConnection } from '../../octopush-wa.ts';
import type { OctopushWaConfig } from './octopush.ts';
import { legacyDbProvider } from '../../db/deployment-guard.ts';

/**
 * Configuration of the production secure link (spec public-simpanan-sukarela/22). Everything comes from the environment; nothing here
 * has a default secret. The feature is off unless PSS_PRODUCTION=1, and the loader refuses anything incomplete (fail closed).
 */
export type Env = Record<string, string | undefined>;
/** A missing OTP template blocks issuance and OTP delivery. Existing records and receipts remain readable. */
export type WhatsAppConfig = { phoneNumberId: string; accessToken: string; linkTemplate: string; otpTemplate: string | null; language: string; apiVersion: string };
export type ProductionConfig = {
  databaseUrl: string; production: boolean; publicOrigin: string;
  hashKey: string; encryptionKeyHex: string;
  /** PSS_WA_PROVIDER=octopush sends the link and the OTP through Octopush WA; whatsapp (Meta) is then null. */
  octopush?: OctopushWaConfig | null;
  whatsapp: WhatsAppConfig | null; smtp: SmtpDeliveryConfig | null;
  /** Where the verification code (OTP) goes. PSS_OTP_CHANNEL=EMAIL|WHATSAPP, default WHATSAPP; EMAIL needs the SMTP settings. */
  otpChannel: 'WHATSAPP' | 'EMAIL';
};

export class PssConfigError extends Error { readonly field: string; constructor(field: string) { super(`PSS_CONFIGURATION_INVALID:${field}`); this.field = field; this.name = 'PssConfigError'; } }

export const productionSecureLinkEnabled = (env: Env = process.env): boolean => env.PSS_PRODUCTION === '1';

const HEX64 = /^[0-9a-f]{64}$/;
const PRODUCTION_DATABASE = 'n1608204_kkisi_pss';

/**
 * The self-managed MariaDB on .178 (db-migration-niagahoster-to-178): reached directly at exactly LEGACY_DB_HOST:LEGACY_DB_PORT, and only
 * when LEGACY_DB_PROVIDER=self-managed passes the shared guard. Any other non-loopback host stays refused.
 */
function selfManagedTarget(url: URL, env: Env): boolean {
  try { if (legacyDbProvider(env) !== 'self-managed') return false; } catch { return false; }
  const host = (env.LEGACY_DB_HOST ?? '').trim().toLowerCase(), port = (env.LEGACY_DB_PORT ?? '').trim();
  return host !== '' && url.hostname.toLowerCase() === host && (url.port || '3306') === port;
}

/**
 * The feature database: in production the tunnel (127.0.0.1:3307) or the self-managed server, always n1608204_kkisi_pss; outside
 * production a loopback test database.
 */
export function validateFeatureDatabaseUrl(raw: string | undefined, production: boolean, env: Env = {}): string {
  let url: URL;
  try { url = new URL(raw ?? ''); } catch { throw new PssConfigError('DATABASE_URL_PSS'); }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const limit = Number(url.searchParams.get('connection_limit') ?? '2');
  const user = decodeURIComponent(url.username);
  if (url.protocol !== 'mysql:' || !user || !url.password || ['root', 'admin', 'n1608204_kkisi'].includes(user) || !Number.isInteger(limit) || limit < 1 || limit > 2) throw new PssConfigError('DATABASE_URL_PSS');
  if (production && database === PRODUCTION_DATABASE && selfManagedTarget(url, env)) return url.href;
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new PssConfigError('DATABASE_URL_PSS');
  if (production ? database !== PRODUCTION_DATABASE || url.port !== '3307' : !/^kkisi_pss(_test)?$/.test(database)) throw new PssConfigError('DATABASE_URL_PSS');
  return url.href;
}

/** Whether a WhatsApp OTP can be sent at all (Meta may be configured without an OTP template). */
export const whatsappOtpConfigured = (config: Pick<ProductionConfig, 'octopush' | 'whatsapp'>): boolean => !!(config.octopush?.otpContentId || config.whatsapp?.otpTemplate);

/** Everything is required: a broken Octopush setup never falls back to Meta. */
function octopushConfig(env: Env): OctopushWaConfig {
  const connection = octopushConnection(env);
  if ('invalid' in connection) throw new PssConfigError(connection.invalid);
  const linkContentId = (env.OWA_CONTENT_ID ?? '').trim(), otpContentId = (env.OWA_OTP_CONTENT_ID ?? '').trim();
  if (!isUuid(linkContentId)) throw new PssConfigError('OWA_CONTENT_ID');
  if (!isUuid(otpContentId) || otpContentId === linkContentId) throw new PssConfigError('OWA_OTP_CONTENT_ID');
  return { ...connection, linkContentId, otpContentId };
}

function whatsappConfig(env: Env): WhatsAppConfig | null {
  const keys = ['PSS_WA_PHONE_NUMBER_ID', 'PSS_WA_ACCESS_TOKEN', 'PSS_WA_TEMPLATE_LINK'] as const;
  const present = keys.filter((k) => (env[k] ?? '').trim() !== '');
  if (present.length === 0) return null;
  if (present.length !== keys.length) throw new PssConfigError(keys.find((k) => !present.includes(k))!);
  const config = {
    phoneNumberId: env.PSS_WA_PHONE_NUMBER_ID!.trim(), accessToken: env.PSS_WA_ACCESS_TOKEN!.trim(),
    linkTemplate: env.PSS_WA_TEMPLATE_LINK!.trim(), otpTemplate: (env.PSS_WA_TEMPLATE_OTP ?? '').trim() || null,
    language: (env.PSS_WA_LANG ?? 'id').trim(), apiVersion: (env.PSS_WA_API_VERSION ?? 'v21.0').trim(),
  };
  if (!/^\d{5,20}$/.test(config.phoneNumberId)) throw new PssConfigError('PSS_WA_PHONE_NUMBER_ID');
  if (!/^[A-Za-z0-9_-]{20,1024}$/.test(config.accessToken)) throw new PssConfigError('PSS_WA_ACCESS_TOKEN');
  for (const [field, name] of [['PSS_WA_TEMPLATE_LINK', config.linkTemplate], ['PSS_WA_TEMPLATE_OTP', config.otpTemplate ?? 'none']] as const) if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new PssConfigError(field);
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(config.language)) throw new PssConfigError('PSS_WA_LANG');
  if (!/^v\d{1,2}\.\d$/.test(config.apiVersion)) throw new PssConfigError('PSS_WA_API_VERSION');
  return config;
}

function smtpConfig(env: Env): SmtpDeliveryConfig | null {
  if (!(env.PSS_SMTP_HOST ?? '').trim()) return null;
  const tlsMode = env.PSS_SMTP_TLS === 'STARTTLS' ? 'STARTTLS' : env.PSS_SMTP_TLS === 'TLS' ? 'TLS' : undefined;
  if (!tlsMode) throw new PssConfigError('PSS_SMTP_TLS');
  if (!env.PSS_SMTP_USER || !env.PSS_SMTP_PASS || !env.PSS_SMTP_FROM) throw new PssConfigError('PSS_SMTP_USER');
  // Shape is validated by createSmtpDeliveryProvider itself (it refuses anything incomplete).
  return { enabled: true, deliveryAuthorized: true, host: (env.PSS_SMTP_HOST ?? "").trim(), port: Number(env.PSS_SMTP_PORT ?? (tlsMode === 'TLS' ? 465 : 587)), tlsMode,
    auth: { user: env.PSS_SMTP_USER, pass: env.PSS_SMTP_PASS }, from: env.PSS_SMTP_FROM.trim() };
}

export function loadProductionConfig(env: Env = process.env): ProductionConfig {
  if (!productionSecureLinkEnabled(env)) throw new PssConfigError('PSS_PRODUCTION');
  const production = env.APP_ENV === 'production';
  let origin: URL;
  try { origin = new URL(env.APP_ORIGIN ?? ''); } catch { throw new PssConfigError('APP_ORIGIN'); }
  if ((production && origin.protocol !== 'https:') || origin.pathname !== '/' || origin.search || origin.hash) throw new PssConfigError('APP_ORIGIN');
  const hashKey = env.PSS_HASH_KEY ?? '', encryptionKeyHex = env.PSS_ENCRYPTION_KEY ?? '';
  if (!HEX64.test(hashKey)) throw new PssConfigError('PSS_HASH_KEY');
  if (!HEX64.test(encryptionKeyHex) || encryptionKeyHex === hashKey) throw new PssConfigError('PSS_ENCRYPTION_KEY');
  const provider = (env.PSS_WA_PROVIDER ?? 'meta').trim().toLowerCase();
  if (provider !== 'meta' && provider !== 'octopush') throw new PssConfigError('PSS_WA_PROVIDER');
  const octopush = provider === 'octopush' ? octopushConfig(env) : null;
  const whatsapp = octopush ? null : whatsappConfig(env), smtp = smtpConfig(env);
  if (!octopush && !whatsapp && !smtp && production) throw new PssConfigError('PSS_DELIVERY');
  const otpChannel = (env.PSS_OTP_CHANNEL ?? 'WHATSAPP').trim().toUpperCase();
  if (otpChannel !== 'WHATSAPP' && otpChannel !== 'EMAIL') throw new PssConfigError('PSS_OTP_CHANNEL');
  if (otpChannel === 'EMAIL' && !smtp) throw new PssConfigError('PSS_OTP_CHANNEL');
  return { databaseUrl: validateFeatureDatabaseUrl(env.DATABASE_URL_PSS, production, env), production, publicOrigin: origin.origin, hashKey, encryptionKeyHex, octopush, whatsapp, smtp, otpChannel };
}
