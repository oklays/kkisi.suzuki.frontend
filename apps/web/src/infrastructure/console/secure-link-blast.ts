import { SecureLinkRefused, type SecureAccess, type SecureLinkIssuer } from '@koperasi/application/kosipa/wajib-link';
import type { CapabilitySet } from '@koperasi/domain/console/capabilities';
import type { ProductionSecureLinkService } from '../public-savings/production/service.ts';

/**
 * Personal secure links (spec 22) for the "Link Simpanan Wajib" WhatsApp blast. Available only where the secure link itself runs in production
 * (PSS_PRODUCTION=1) with console operator authorization (PSS_OPERATOR_AUTH=CONSOLE + operator policy), and only for a console user the policy
 * allows to ISSUE_LINK — the same rule as the "Link pengajuan simpanan" screen. Links are issued with channel COPY (the service sends nothing);
 * the blast sends them and reports the delivery back.
 */
type Env = Record<string, string | undefined>;
/** Refusals that concern one member; anything else (service off, database down) stops the run. */
const MEMBER_REFUSALS = new Set(['PENDING_CONFLICT', 'ASSISTED_REQUIRED', 'MEMBER_INACTIVE', 'MEMBER_UNAVAILABLE', 'CONTACT_MISSING', 'CONTACT_PHONE_MISSING', 'CONTACT_NOT_OPTED_IN', 'CONTACT_OPTED_OUT', 'INVALID_INPUT']);

export type SecureOperator = { actorRef: string; branch: string };
/** Issuer over a secure link service; exported for tests. */
export function secureLinkIssuer(service: Pick<ProductionSecureLinkService, 'issueLink' | 'revokeLink' | 'recordLinkDelivery'>, origin: string, operator: SecureOperator): SecureLinkIssuer {
  return {
    linkPrefix: `${origin}/simpanan-sukarela?k=`,
    async issue(memberId) {
      try {
        const out = await service.issueLink(String(memberId), operator, 'COPY');
        return { linkRef: out.linkRef, url: `${origin}${out.url}`, expiresAt: out.expiresAt };
      } catch (error) {
        const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'SECURE_LINK_UNAVAILABLE';
        throw new SecureLinkRefused(code, !MEMBER_REFUSALS.has(code));
      }
    },
    delivered: (linkRef, status, providerRef, error) => service.recordLinkDelivery(linkRef, status, providerRef, error),
    revoke: async (linkRef, reason) => { await service.revokeLink(linkRef, reason.slice(0, 200), operator); },
  };
}

/** A console session the route has already validated, with its server-derived capabilities (read-only status only). */
export type ValidatedSession = { ctx: { userId: number; roleId: number; companyId: number; canSwitchBranch: boolean }; capabilities: CapabilitySet };

/**
 * The ISSUE_LINK operator decision (same policy, roles, capabilities and branch rules as the "Link pengajuan simpanan" screen).
 * POST (sending): the full authorizer, which re-validates the session WITH CSRF. GET status (read-only, browsers send no Origin on a GET):
 * the same decision on the session the route already validated, without the CSRF step, because nothing is issued or sent.
 */
export async function secureOperator(request: Request, env: Env = process.env, readOnly?: ValidatedSession): Promise<SecureOperator | 'UNCONFIGURED' | 'NOT_ALLOWED'> {
  if (env.PSS_PRODUCTION !== '1' || env.PSS_OPERATOR_AUTH !== 'CONSOLE') return 'UNCONFIGURED';
  try {
    const { authorizePublicSavingsOperator, createPublicSavingsOperatorAuthorizer, loadPublicSavingsOperatorPolicy } = await import('../public-savings/operator-authorization.ts');
    const policy = await loadPublicSavingsOperatorPolicy(env.PSS_OPERATOR_POLICY_FILE, env.PSS_OPERATOR_POLICY_JSON);
    const auth = readOnly
      ? await createPublicSavingsOperatorAuthorizer({ policy, guard: async () => ({ ok: true as const, ctx: readOnly.ctx }), capabilities: async () => readOnly.capabilities })(request, 'ISSUE_LINK')
      : await authorizePublicSavingsOperator(request, 'ISSUE_LINK', {}, policy);
    if ('response' in auth) return auth.response.status === 403 ? 'NOT_ALLOWED' : 'UNCONFIGURED';
    return { actorRef: auth.actor.actorRef, branch: auth.actor.branch };
  } catch {
    return 'UNCONFIGURED';
  }
}

/** Secure link access for this console request (re-authorised on every request, so removing a grant takes effect at once). */
export async function secureBlastAccess(request: Request, env: Env = process.env, readOnly?: ValidatedSession): Promise<SecureAccess> {
  const operator = await secureOperator(request, env, readOnly);
  if (typeof operator === 'string') return { unavailable: operator };
  try {
    const [{ productionSecureLinkService }, { loadProductionConfig, whatsappOtpConfigured }] = await Promise.all([import('../public-savings/production/runtime.ts'), import('../public-savings/production/config.ts')]);
    const config = loadProductionConfig(env);
    if (!(config.otpChannel === 'EMAIL' ? config.smtp : whatsappOtpConfigured(config))) return { unavailable: 'UNCONFIGURED' };
    return { issuer: secureLinkIssuer(productionSecureLinkService(env), config.publicOrigin, operator) };
  } catch {
    return { unavailable: 'UNCONFIGURED' };
  }
}
