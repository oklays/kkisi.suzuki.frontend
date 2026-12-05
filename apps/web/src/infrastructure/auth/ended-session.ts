import { cookies } from 'next/headers';
import { isWellFormedSid } from '@koperasi/domain/auth/session-policy';
import { getContainer } from './container.ts';

/**
 * True when the browser still carries a session that was revoked because the same account logged in on another
 * device. Only the cookie holder learns this about their own session. Any failure answers false: the login page
 * must always render.
 */
export async function supersededOnThisDevice(): Promise<boolean> {
  try {
    const { services } = getContainer();
    const sid = (await cookies()).get(services.config.cookieName)?.value;
    if (!isWellFormedSid(sid)) return false;
    const session = await services.deps.sessions.find(services.deps.identity.sidToHash(sid));
    return session?.revokedReason === 'superseded';
  } catch { return false; }
}
