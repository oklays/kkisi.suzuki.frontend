import { csvDocument } from './csv.ts';

/**
 * "Link Simpanan Wajib" (console): admins share ONE link to the PWA Anggota page <MEMBER_APP_ORIGIN>/simpanan-wajib, where the member logs in
 * with their own S-MART account and asks for a higher Simpanan Wajib deduction (approval stays in KOSIPA). Nothing here writes business data;
 * there is no per-member token. Pure rules shared by the console page, its API and the tests.
 */
export const WAJIB_LINK_PATH = '/simpanan-wajib';
export const MESSAGE_MAX = 1000;
export const LINK_PLACEHOLDER = '{link}';

/** Polite Indonesian template without personal data; {link} is replaced by the PWA link. */
export const DEFAULT_WAJIB_MESSAGE = [
  'Assalamualaikum / Salam sejahtera, Bapak/Ibu anggota Koperasi KKISI Tambun 2.',
  '',
  'Koperasi membuka pengajuan kenaikan potongan Simpanan Wajib melalui aplikasi S-MART. Silakan buka tautan berikut, masuk dengan akun S-MART Anda, periksa potongan Simpanan Wajib saat ini, lalu ajukan nominal baru:',
  LINK_PLACEHOLDER,
  '',
  'Kenaikan berlaku mulai bulan berikutnya setelah disetujui pengurus. Mohon tidak membagikan kode atau kata sandi akun Anda kepada siapa pun.',
  '',
  'Terima kasih.',
].join('\n');

/** MEMBER_APP_ORIGIN -> bare origin, or null (not configured / invalid: the page fails closed). Production requires HTTPS. */
export function parseMemberAppOrigin(raw: string | undefined, production: boolean): string | null {
  if (!raw || !raw.trim()) return null;
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production && ['127.0.0.1', 'localhost'].includes(url.hostname))) return null;
  return url.origin;
}
export const wajibLink = (origin: string): string => `${origin}${WAJIB_LINK_PATH}`;

/** Indonesian mobile number (m_anggota.no_telp is free text) -> 62xxxxxxxxxx, or null. Spaces, dots, dashes and brackets are ignored. */
export function normalizeIndonesianMobile(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[\s().-]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  else if (digits.startsWith('8')) digits = '62' + digits;
  return /^628\d{8,11}$/.test(digits) ? digits : null;
}
export type WhatsAppStatus = 'VALID' | 'INVALID' | 'EMPTY';
export function whatsappStatus(raw: string | null | undefined): WhatsAppStatus {
  if (typeof raw !== 'string' || !raw.trim() || /^[0\s.-]*$/.test(raw)) return 'EMPTY';
  return normalizeIndonesianMobile(raw) ? 'VALID' : 'INVALID';
}
/** Why a member is skipped, in words shown to the admin. */
export const SKIP_REASON: Record<Exclude<WhatsAppStatus, 'VALID'>, string> = {
  EMPTY: 'Nomor WhatsApp belum tercatat di data anggota',
  INVALID: 'Nomor di data anggota bukan nomor HP Indonesia yang valid',
};

/** Message text: the admin's template with every {link} replaced; when the template has no {link}, the link is appended. Bounded. */
export function renderWajibMessage(template: string, link: string): string {
  const base = (typeof template === 'string' ? template : '').replace(/\r\n?/g, '\n').trim() || DEFAULT_WAJIB_MESSAGE;
  const text = base.includes(LINK_PLACEHOLDER) ? base.split(LINK_PLACEHOLDER).join(link) : `${base}\n\n${link}`;
  return text.slice(0, MESSAGE_MAX + link.length);
}
export function validateTemplate(template: string): string | null {
  if (typeof template !== 'string' || !template.trim()) return 'Pesan tidak boleh kosong.';
  if (template.length > MESSAGE_MAX) return `Pesan maksimal ${MESSAGE_MAX} karakter.`;
  return null;
}

/** https://wa.me/?text=… (WhatsApp chooses the chat) or https://wa.me/62…?text=… (one member). An invalid number never yields a link. */
export function waMeUrl(text: string, phone?: string | null): string | null {
  if (phone !== undefined && phone !== null && !/^628\d{8,11}$/.test(phone)) return null;
  return `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`;
}

// ------------------------------------------------------------------------------------------------------------- member filter
export type WajibLinkFilter = { q: string; section: string; location: string; validOnly: boolean };
export const EMPTY_FILTER: WajibLinkFilter = Object.freeze({ q: '', section: '', location: '', validOnly: false });
export const PAGE_SIZES = [10, 25, 50] as const;
const FILTER_TEXT = /^[\p{L}\p{N} .,'&/()-]{0,60}$/u;

/** Strict parse of the filter from a query string or a JSON body; anything unexpected is dropped, never passed to SQL as-is. */
export function parseWajibLinkFilter(raw: Record<string, unknown> | null | undefined): WajibLinkFilter {
  const text = (v: unknown) => (typeof v === 'string' && FILTER_TEXT.test(v.trim()) ? v.trim() : '');
  return { q: text(raw?.q), section: text(raw?.section), location: text(raw?.location), validOnly: raw?.validOnly === true || raw?.validOnly === '1' || raw?.validOnly === 'true' };
}
export function parsePage(raw: Record<string, unknown> | null | undefined): { page: number; size: number } {
  const size = Number(raw?.size);
  const page = Number(raw?.page);
  return { size: (PAGE_SIZES as readonly number[]).includes(size) ? size : 25, page: Number.isSafeInteger(page) && page >= 1 && page <= 10_000 ? page : 1 };
}

// ------------------------------------------------------------------------------------------------------------------ selection
/**
 * Selection never holds thousands of ids in the browser: either explicit ids (picked row by row / page by page, bounded) or
 * "every result of this filter" kept as the filter itself plus an exclusion list.
 */
export const MAX_EXPLICIT = 500, MAX_EXCLUDED = 500;
export type Selection = { mode: 'ids'; ids: number[] } | { mode: 'filter'; filter: WajibLinkFilter; excluded: number[] };
export const NO_SELECTION: Selection = Object.freeze({ mode: 'ids', ids: [] }) as Selection;

export function isSelected(s: Selection, id: number): boolean {
  return s.mode === 'ids' ? s.ids.includes(id) : !s.excluded.includes(id);
}
export function toggleMember(s: Selection, id: number): Selection {
  if (s.mode === 'ids') return s.ids.includes(id) ? { mode: 'ids', ids: s.ids.filter((x) => x !== id) } : { mode: 'ids', ids: [...s.ids, id].slice(0, MAX_EXPLICIT) };
  return s.excluded.includes(id) ? { ...s, excluded: s.excluded.filter((x) => x !== id) } : { ...s, excluded: [...s.excluded, id].slice(0, MAX_EXCLUDED) };
}
/** Header checkbox of the current page: selects every row of the page, or clears them when all were selected. */
export function togglePage(s: Selection, pageIds: readonly number[]): Selection {
  const all = pageIds.length > 0 && pageIds.every((id) => isSelected(s, id));
  if (s.mode === 'ids') {
    const ids = all ? s.ids.filter((id) => !pageIds.includes(id)) : [...new Set([...s.ids, ...pageIds])].slice(0, MAX_EXPLICIT);
    return { mode: 'ids', ids };
  }
  const excluded = all ? [...new Set([...s.excluded, ...pageIds])].slice(0, MAX_EXCLUDED) : s.excluded.filter((id) => !pageIds.includes(id));
  return { ...s, excluded };
}
export const selectAllFiltered = (filter: WajibLinkFilter): Selection => ({ mode: 'filter', filter: { ...filter }, excluded: [] });
export const clearSelection = (): Selection => ({ mode: 'ids', ids: [] });
/** 'all' | 'some' | 'none' for the header checkbox (some = indeterminate). */
export function pageState(s: Selection, pageIds: readonly number[]): 'all' | 'some' | 'none' {
  const n = pageIds.filter((id) => isSelected(s, id)).length;
  return n === 0 ? 'none' : n === pageIds.length ? 'all' : 'some';
}
/** Selected count: explicit ids, or the filter total minus the exclusions that belong to it. */
export function selectedCount(s: Selection, filteredTotal: number): number {
  return s.mode === 'ids' ? s.ids.length : Math.max(0, filteredTotal - s.excluded.length);
}
export function parseSelection(raw: unknown): Selection | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ids = (v: unknown, max: number) => (Array.isArray(v) && v.length <= max && v.every((x) => Number.isSafeInteger(x) && (x as number) > 0) ? [...new Set(v as number[])] : null);
  if (r.mode === 'ids') { const list = ids(r.ids, MAX_EXPLICIT); return list ? { mode: 'ids', ids: list } : null; }
  if (r.mode === 'filter') { const excluded = ids(r.excluded, MAX_EXCLUDED); return excluded ? { mode: 'filter', filter: parseWajibLinkFilter(r.filter as Record<string, unknown>), excluded } : null; }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------- send queue
/**
 * Sequential WhatsApp queue: one wa.me per click ("Kirim berikutnya" / "Lewati"), never several tabs at once. Members are fetched in
 * batches by keyset cursor (member id); a member without a valid number is skipped automatically with the reason shown.
 * The state is plain JSON so it survives a page refresh (sessionStorage) while the console session lasts.
 */
export type QueueMember = { id: number; name: string; masked: string; whatsapp: WhatsAppStatus; phone: string | null };
export type QueueState = {
  selection: Selection; total: number; cursor: number; done: boolean;
  pending: QueueMember[]; position: number; sent: number; skipped: number;
  log: { id: number; name: string; outcome: 'SENT' | 'SKIPPED'; reason?: string }[];
};
export const startQueue = (selection: Selection, total: number): QueueState =>
  ({ selection, total, cursor: 0, done: false, pending: [], position: 0, sent: 0, skipped: 0, log: [] });
export const currentMember = (q: QueueState): QueueMember | null => q.pending[0] ?? null;
/** Adds a fetched batch; the next fetch starts after the last id. An empty batch ends the queue. */
export function addBatch(q: QueueState, batch: readonly QueueMember[]): QueueState {
  if (batch.length === 0) return { ...q, done: q.pending.length === 0, cursor: q.cursor };
  return { ...q, pending: [...q.pending, ...batch], cursor: batch[batch.length - 1].id };
}
/** Members without a valid number at the head of the queue are skipped automatically (with reason). */
export function skipInvalid(q: QueueState): { state: QueueState; skipped: QueueMember[] } {
  const skipped: QueueMember[] = [];
  let state = q;
  while (state.pending[0] && state.pending[0].whatsapp !== 'VALID') {
    const m = state.pending[0];
    skipped.push(m);
    state = { ...state, pending: state.pending.slice(1), position: state.position + 1, skipped: state.skipped + 1,
      log: [...state.log, { id: m.id, name: m.name, outcome: 'SKIPPED' as const, reason: SKIP_REASON[m.whatsapp as 'EMPTY' | 'INVALID'] }].slice(-200) };
  }
  return { state, skipped };
}
export function markCurrent(q: QueueState, outcome: 'SENT' | 'SKIPPED'): QueueState {
  const m = q.pending[0];
  if (!m) return q;
  return { ...q, pending: q.pending.slice(1), position: q.position + 1, sent: q.sent + (outcome === 'SENT' ? 1 : 0), skipped: q.skipped + (outcome === 'SKIPPED' ? 1 : 0),
    log: [...q.log, { id: m.id, name: m.name, outcome, ...(outcome === 'SKIPPED' ? { reason: 'Dilewati admin' } : {}) }].slice(-200) };
}
export const needsBatch = (q: QueueState): boolean => !q.done && q.pending.length === 0;

// ---------------------------------------------------------------------------------------------------------------------- export
export type ExportMember = { name: string; phone: string | null };
/** CSV for a WhatsApp Business broadcast list: name, normalised number (62…), message. Members without a valid number are left out. */
export function wajibLinkCsv(members: readonly ExportMember[], message: string): { body: string; rows: number; skipped: number } {
  const valid = members.filter((m) => m.phone && /^628\d{8,11}$/.test(m.phone));
  return { body: csvDocument([['nama', 'nomor_whatsapp', 'pesan'], ...valid.map((m) => [m.name, m.phone, message])]), rows: valid.length, skipped: members.length - valid.length };
}

// ------------------------------------------------------------------------------------------------------ WhatsApp blast (API)
/**
 * Automatic sending through the api.co.id Chat Gateway (WhatsApp Cloud API reseller). Two modes, chosen on the server:
 *   TEMPLATE: the configured template is APPROVED by Meta. Body {{1}} = member name, {{2}} = deadline label; the URL button carries the link.
 *   MESSAGE:  the template is not approved yet. The admin's text goes as an interactive "cta_url" message; the button opens the link.
 *             WhatsApp only delivers such free-form messages inside the 24-hour window after the member last wrote to the number.
 */
export type BlastMode = 'TEMPLATE' | 'MESSAGE';
/** WhatsApp limits the cta_url button text to 20 characters. */
export const BLAST_BUTTON_TEXT = 'Ajukan Kenaikan';
export const BLAST_BATCH_MAX = 10;
/** A member whose link was sent or queued this recently is skipped unless the admin explicitly asks to send again. */
export const BLAST_RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Personal links per rolling 24 h through a gateway whose sender limit (1000) is shared with the OTP: every link needs room for at least one code. */
export const BLAST_DAILY_LINK_MAX = 500;
export type BlastOutcome = 'SENT' | 'QUEUED' | 'FAILED' | 'SKIPPED';
export type BlastSkipReason = 'EMPTY' | 'INVALID' | 'RECENT' | 'LINK_ACTIVE' | 'NOT_TEST_RECIPIENT';
export const BLAST_SKIP_REASON: Record<BlastSkipReason, string> = {
  ...SKIP_REASON,
  RECENT: 'Link sudah dikirim atau diantrekan dalam 24 jam terakhir',
  LINK_ACTIVE: 'Link pribadi yang dikirim sebelumnya masih berlaku',
  NOT_TEST_RECIPIENT: 'Bukan nomor uji (mode uji aktif di server)',
};

/** Body of a MESSAGE-mode blast: the admin's text without the {link} placeholder (the button opens the link). */
export function blastMessageBody(template: string): string {
  const base = (typeof template === 'string' ? template : '').replace(/\r\n?/g, '\n').trim() || DEFAULT_WAJIB_MESSAGE;
  const text = base.split(LINK_PLACEHOLDER).join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.slice(0, MESSAGE_MAX);
}

/** Template parameter text: WhatsApp refuses new lines, tabs and runs of spaces in a parameter. */
export function templateParam(value: string, max = 60): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);
}

/** Distinct {{n}} placeholders of a template text, ascending. */
export function templateVariables(text: string | null | undefined): number[] {
  return [...new Set([...(text ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
}

/**
 * The parameter of a dynamic URL button. Meta allows one placeholder at the END of the URL: `https://host/path/{{1}}` takes the suffix of
 * the link; a URL that is only `{{n}}` takes the whole link. A static URL needs no parameter (null) but must BE the link. Anything else cannot carry it.
 */
export function urlButtonParameter(buttonUrl: string, link: string): { ok: true; parameter: string | null } | { ok: false } {
  const vars = templateVariables(buttonUrl);
  if (vars.length === 0) return buttonUrl.trim() === link ? { ok: true, parameter: null } : { ok: false };
  const m = /^(.*?)\{\{\s*\d+\s*\}\}$/.exec(buttonUrl.trim());
  if (vars.length !== 1 || !m) return { ok: false };
  const prefix = m[1];
  if (!link.startsWith(prefix) || link.length === prefix.length) return { ok: false };
  return { ok: true, parameter: link.slice(prefix.length) };
}

const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
/** Today in WIB (UTC+7) as YYYY-MM-DD. */
export const wibDate = (now: Date): string => new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
/**
 * "Batas pengajuan" chosen by the admin (YYYY-MM-DD, WIB) -> the template text "31 Desember 2026, 23.59", or null when it is not a real date,
 * lies before today (WIB) or more than a year ahead.
 */
export function blastDeadlineLabel(raw: unknown, now: Date): string | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, mo, d] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  const today = wibDate(now);
  const limit = wibDate(new Date(now.getTime() + 366 * 86400_000));
  if (raw < today || raw > limit) return null;
  return `${d} ${MONTHS_ID[mo - 1]} ${y}, 23.59`;
}

// ------------------------------------------------------------------------------------- blast with a personal secure link
/**
 * Second link kind of the blast: instead of the shared S-MART link, every selected member gets their own secure link (no login, token,
 * expiry, OTP before submitting; spec 22) issued by the secure link service and sent in the same run.
 */
export type BlastLinkKind = 'SHARED' | 'SECURE';
/** Why the secure link service refused a member, in words for the admin (codes from the secure link service). */
export const SECURE_REFUSAL: Record<string, string> = {
  PENDING_CONFLICT: 'Masih ada pengajuan simpanan yang belum diputuskan',
  ASSISTED_REQUIRED: 'Potongan Simpanan Wajib aktif tidak dapat dipastikan; perlu dibantu petugas',
  MEMBER_INACTIVE: 'Status anggota tidak aktif',
  MEMBER_UNAVAILABLE: 'Data anggota tidak ditemukan',
  CONTACT_MISSING: 'Tidak ada nomor WhatsApp valid untuk kode verifikasi (OTP)',
  CONTACT_PHONE_MISSING: 'Nomor WhatsApp belum tercatat atau tidak valid',
  CONTACT_NOT_OPTED_IN: 'Belum ada persetujuan kategori Layanan di Octopush WA',
  CONTACT_OPTED_OUT: 'Anggota meminta tidak dikirimi (daftar tahan di Octopush WA)',
};
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
/** Epoch ms -> "13 Desember 2026, 17.41" in WIB (UTC+7). */
export function wibDateTimeLabel(ms: number): string {
  const d = new Date(ms + 7 * 3600_000);
  const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}.${mm}`;
}
/** Free-form body (template not approved yet) of a personal secure link; the cta_url button opens the link. */
export function secureMessageBody(name: string, expiresLabel: string): string {
  return [
    `Halo Bapak/Ibu ${templateParam(name) || 'Anggota'}.`, '',
    'Pengajuan kenaikan Simpanan Wajib KKISI Anda sudah siap dicek. Silakan buka tautan pribadi Anda melalui tombol di bawah untuk melihat detail dan verifikasi.', '',
    'Tekan “Kirim kode verifikasi” untuk menerima OTP di nomor WhatsApp Anda yang terdaftar di koperasi.',
    `Tautan berlaku hingga ${expiresLabel} WIB. Jangan bagikan tautan ini kepada siapa pun.`,
  ].join('\n');
}
