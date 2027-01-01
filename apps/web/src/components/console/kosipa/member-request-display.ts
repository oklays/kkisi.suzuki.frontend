import { formatRupiah, fromMinorUnits } from '@koperasi/domain/money/rupiah';

export const REQUEST_STATUS_LABELS: Readonly<Record<string, string>> = {
  ALL: 'Semua status',
  OPEN: 'Menunggu',
  POSTING: 'Diproses',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
};

export const REQUEST_CHANNEL_LABELS = {
  pwa: 'Aplikasi anggota',
  smartkkisi: 'S-MART lama',
  'public-link': 'Tautan publik',
} as const;

export function requestStatus(status: string | null) {
  return status ? REQUEST_STATUS_LABELS[status] ?? status : 'Tidak tercatat';
}

export function requestAmount(value: string | null | undefined) {
  return formatRupiah(value != null && /^-?\d+(\.\d+)?$/.test(value) ? value : null);
}

export function requestDifference(previous?: string | null, requested?: string | null) {
  const old = /^(-?\d+)(?:\.(\d{1,18}))?$/.exec(previous ?? '');
  const next = /^(-?\d+)(?:\.(\d{1,18}))?$/.exec(requested ?? '');
  if (!old || !next) return { label: '—', tone: 'unknown' };
  const scale = Math.max(old[2]?.length ?? 0, next[2]?.length ?? 0);
  const units = (m: RegExpExecArray) => BigInt(m[1] + (m[2] ?? '').padEnd(scale, '0'));
  const diff = units(next) - units(old);
  const label = formatRupiah(fromMinorUnits(diff, scale));
  return diff > BigInt(0)
    ? { label: '+' + label, tone: 'increase' }
    : { label, tone: diff < BigInt(0) ? 'decrease' : 'same' };
}

const monthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function requestMonth(value?: string | null) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(value ?? '');
  return match && Number(match[1]) >= 1000 ? monthFormatter.format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1))) : '—';
}

const dayFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Database date or datetime text, already in Jakarta time: '31 Desember 2026' or '31 Desember 2026, 18.08 WIB'. */
export function requestStamp(value?: string | null) {
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(value ?? '');
  if (!match) return value || '—';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.getUTCMonth() !== Number(match[2]) - 1) return '—';
  return dayFormatter.format(date) + (match[4] ? `, ${match[4]}.${match[5]} WIB` : '');
}
