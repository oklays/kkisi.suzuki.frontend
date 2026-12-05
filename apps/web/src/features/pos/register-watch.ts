import type { PosSession } from './types.ts';

/** GET /api/pos/register body (see readRegister): only the fields the counter compares. */
export type RegisterSnapshot = { open: { noref: string; stale: boolean } | null; warnings: string[] };

/**
 * The page renders the register state once. Another device or the legacy POS can close, reopen or duplicate the
 * session afterwards; any difference means the screen no longer describes the register a payment will use.
 */
export function registerChanged(rendered: PosSession['register'], live: RegisterSnapshot): boolean {
  if ((rendered.open?.noref ?? null) !== (live.open?.noref ?? null)) return true;
  if (rendered.multiple !== live.warnings.includes('MULTIPLE_OPEN')) return true;
  return !!rendered.open && rendered.open.stale !== live.open?.stale;
}

/** Checkout codes that mean the register moved under this screen: re-read it instead of trusting the page. */
export const REGISTER_ERRORS: ReadonlySet<string> = new Set(['REGISTER_CLOSED', 'REGISTER_AMBIGUOUS', 'REGISTER_STALE']);
