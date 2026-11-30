// Share link for raising Simpanan Wajib (sent to members over WhatsApp). Pure helpers, shared by the page, the login screen and tests.

/** Path of the share link; the login screen keeps it as `next` for members who are not signed in yet. */
export const WAJIB_LINK_PATH = '/simpanan-wajib';

/** The legacy jenis simpanan text of a Simpanan Wajib deduction ("SIMPANAN WAJIB", "Wajib", ...). */
export const isWajibDeduction = (type: string | null | undefined): boolean => /\bwajib\b/i.test(type ?? '');

/** True when a login was started from the share link (exact path, optional query). */
export const isWajibLinkNext = (next: string | null | undefined): boolean => next === WAJIB_LINK_PATH || (next ?? '').startsWith(`${WAJIB_LINK_PATH}?`);
