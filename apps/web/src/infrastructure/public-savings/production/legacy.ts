import { Prisma, type PrismaClient } from '@prisma/client';
import { nikLookupKeys } from '@koperasi/domain/kosipa';

/**
 * Read-only legacy facts for the production secure link, through the existing KOSIPA reader (SELECT only). Every value is cast to text
 * in SQL: non-strict legacy data (zero dates, decimals) never reaches the driver as a typed value.
 */
export type LegacyMember = { id: number; nik: string; name: string; section: string | null; location: string | null; phone: string | null; email: string | null; status: string | null; exited: boolean };
export type LegacyDeduction = { type: string; amount: string | null; status: number | null };
export interface LegacyPort {
  member(id: number): Promise<LegacyMember | null>;
  deductions(nik: string): Promise<LegacyDeduction[]>;
  /** OPEN requests of these savings types for the member, across every channel (legacy app, PWA, secure link). */
  openRequests(nik: string, types: readonly string[]): Promise<number>;
  search(query: string): Promise<LegacyMember[]>;
  requestStatuses(docNos: readonly string[]): Promise<Map<string, string>>;
}

type Row = Record<string, string | null>;
const COLUMNS = Prisma.raw(['id', 'nik_kar', 'nama_kar', 'bagian', 'lokasi', 'no_telp', 'email', 'status_anggota'].map((c) => `CAST(\`${c}\` AS CHAR) AS \`${c}\``).join(', ')
  + ", CAST(DATE_FORMAT(tgl_keluar, '%Y-%m-%d') AS CHAR) AS tgl_keluar");

function toMember(r: Row | undefined): LegacyMember | null {
  if (!r || !/^\d+$/.test(r.id ?? '') || !r.nik_kar) return null;
  const exit = r.tgl_keluar;
  return {
    id: Number(r.id), nik: r.nik_kar, name: (r.nama_kar ?? '').trim(), section: r.bagian?.trim() || null, location: r.lokasi?.trim() || null,
    phone: r.no_telp?.trim() || null, email: r.email?.trim() || null, status: r.status_anggota?.trim() || null,
    exited: !!exit && exit !== '0000-00-00',
  };
}

export function createLegacyReader(db: PrismaClient): LegacyPort {
  const keys = (nik: string) => { try { return nikLookupKeys(nik); } catch { return [nik]; } };
  return {
    async member(id) {
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT ${COLUMNS} FROM m_anggota WHERE id = ${id} LIMIT 2`);
      return rows.length === 1 ? toMember(rows[0]) : null;
    },
    async deductions(nik) {
      const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT CAST(jenis_simpanan AS CHAR) AS type, CAST(CAST(potongan_payroll AS DECIMAL(24,2)) AS CHAR) AS amount,
        CAST(status AS CHAR) AS status FROM m_simpanan_aktif WHERE nik_kar IN (${Prisma.join(keys(nik))}) ORDER BY id DESC LIMIT 30`);
      return rows.map((r) => ({ type: (r.type ?? '').trim(), amount: r.amount, status: r.status === null ? null : Number(r.status) }));
    },
    async openRequests(nik, types) {
      if (!types.length) return 0;
      const [row] = await db.$queryRaw<{ n: bigint | number }[]>(Prisma.sql`SELECT COUNT(*) AS n FROM trans_simpanan_pengajuan
        WHERE nik_kar IN (${Prisma.join(keys(nik))}) AND doc_status = 'OPEN' AND jenis_simpanan IN (${Prisma.join([...types])})`);
      return Number(row?.n ?? 0);
    },
    async search(query) {
      const q = query.trim();
      if (q.length < 2 || q.length > 50) return [];
      const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
      const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT ${COLUMNS} FROM m_anggota
        WHERE (nik_kar = ${q} OR nama_kar LIKE ${like}) AND status_anggota = 'AKTIVE' ORDER BY nama_kar LIMIT 10`);
      return rows.map(toMember).filter((m): m is LegacyMember => m !== null);
    },
    async requestStatuses(docNos) {
      const out = new Map<string, string>();
      if (!docNos.length) return out;
      const rows = await db.$queryRaw<Row[]>(Prisma.sql`SELECT CAST(doc_no AS CHAR) AS doc_no, CAST(doc_status AS CHAR) AS doc_status FROM trans_simpanan_pengajuan
        WHERE doc_no IN (${Prisma.join([...docNos])})`);
      for (const r of rows) if (r.doc_no) out.set(r.doc_no, (r.doc_status ?? '').trim().toUpperCase());
      return out;
    },
  };
}

const DEMO_EMAIL = /^([1-9]\d{0,9}):([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63})$/;

/**
 * Demo only: `PSS_DEMO_OTP_EMAIL=<memberId>:<email>` makes the secure link read that email for that one member, so the OTP of a demo
 * link reaches the owner's mailbox while m_anggota stays untouched. The contact hash includes the email, so removing the variable
 * revokes every link issued under it. Anything malformed is ignored (the real data is used).
 */
export function parseDemoEmail(raw: string | undefined): { memberId: number; email: string } | null {
  const m = DEMO_EMAIL.exec((raw ?? '').trim());
  return m && m[2].length <= 254 ? { memberId: Number(m[1]), email: m[2] } : null;
}

export function withDemoEmail(reader: LegacyPort, raw: string | undefined): LegacyPort {
  const demo = parseDemoEmail(raw);
  if (!demo) return reader;
  console.warn(JSON.stringify({ at: new Date().toISOString(), app: 'web', feature: 'secure-link', event: 'demo_email_override', memberId: demo.memberId }));
  const swap = (m: LegacyMember | null) => (m && m.id === demo.memberId ? { ...m, email: demo.email } : m);
  return {
    ...reader,
    async member(id) { return swap(await reader.member(id)); },
    async search(query) { return (await reader.search(query)).map((m) => swap(m)!); },
  };
}
