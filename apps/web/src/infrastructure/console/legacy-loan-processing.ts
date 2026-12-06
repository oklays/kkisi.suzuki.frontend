const PRODUCTION_BASE = 'https://kosipa.kkisitb2.id/';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function legacyLoanProcessingUrl(docNo: string, menuId: number, env: Record<string, string | undefined> = process.env): string | null {
  if (!/^[A-Za-z0-9./-]{3,50}$/.test(docNo) || !Number.isSafeInteger(menuId) || menuId < 1) return null;
  const configured = env.KOSIPA_LEGACY_BASE_URL ?? (env.APP_ENV === 'production' ? PRODUCTION_BASE : '');
  let base: URL;
  try { base = new URL(configured); } catch { return null; }
  const localHttp = base.protocol === 'http:' && LOOPBACK.has(base.hostname) && env.APP_ENV !== 'production';
  if ((base.protocol !== 'https:' && !localHttp) || base.username || base.password || base.search || base.hash) return null;
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const url = new URL('mobile/pinjaman_mobile_c/detail', base);
  url.search = new URLSearchParams({ id_sub_menu: String(menuId), doc_no: docNo }).toString();
  return url.href;
}
