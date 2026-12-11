import { SecureLinkRefused, type SecureAccess, type SecureLinkIssuer } from '@koperasi/application/kosipa/wajib-link';
import type { ProductionSecureLinkService } from '../public-savings/production/service.ts';

/**
 * Personal secure links (spec 22) for the "Link Simpanan Wajib" WhatsApp blast. Available only where the secure link itself runs in production
 * (PSS_PRODUCTION=1) with console operator authorization (PSS_OPERATOR_AUTH=CONSOLE + operator policy), and only for a console user the policy
 * allows to ISSUE_LINK — the same rule as the "Link pengajuan simpanan" screen. Links are issued with channel COPY (the service sends nothing);
 * the blast sends them and reports the delivery back.
 */
type Env = Record<string, string | undefined>;
/** Refusals that concern one member; anything else (service off, database down) stops the run. */
const MEMBER_REFUSALS = new Set(['PENDING_CONFLICT', 'ASSISTED_REQUIRED', 'MEMBER_INACTIVE', 'MEMBER_UNAVAILABLE', 'CONTACT_MISSING', 'CONTACT_PHONE_MISSING', 'INVALID_INPUT']);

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

/** Secure link access for this console request (re-authorised on every request, so removing a grant takes effect at once). */
export async function secureBlastAccess(request: Request, env: Env = process.env): Promise<SecureAccess> {
  if (env.PSS_PRODUCTION !== '1' || env.PSS_OPERATOR_AUTH !== 'CONSOLE') return { unavailable: 'UNCONFIGURED' };
  try {
    const [{ authorizePublicSavingsOperator, loadPublicSavingsOperatorPolicy }, { productionSecureLinkService }, { loadProductionConfig }] = await Promise.all([
      import('../public-savings/operator-authorization.ts'), import('../public-savings/production/runtime.ts'), import('../public-savings/production/config.ts'),
    ]);
    const policy = await loadPublicSavingsOperatorPolicy();
    const auth = await authorizePublicSavingsOperator(request, 'ISSUE_LINK', {}, policy);
    if ('response' in auth) return { unavailable: auth.response.status === 403 ? 'NOT_ALLOWED' : 'UNCONFIGURED' };
    return { issuer: secureLinkIssuer(productionSecureLinkService(env), loadProductionConfig(env).publicOrigin, { actorRef: auth.actor.actorRef, branch: auth.actor.branch }) };
  } catch {
    return { unavailable: 'UNCONFIGURED' };
  }
}
