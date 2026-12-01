import { Prisma, type PrismaClient } from '@prisma/client';
import { LEGACY_ACTIVE_GROUPS } from '@koperasi/application/kosipa/member-360';
import type { WajibLinkReader, WajibLinkRow } from '@koperasi/application/kosipa/wajib-link';
import type { Selection, WajibLinkFilter } from '@koperasi/domain/kosipa/wajib-link';

/**
 * Read-only member source of "Link Simpanan Wajib" through the KOSIPA reader (SELECT only). Active members follow the legacy KOSIPA
 * dashboard rule (same as the member directory). Every value is a bound parameter; every query is bounded (LIMIT).
 * "Nomor WA valid" in SQL mirrors normalizeIndonesianMobile: separators removed, then 62/0/none + 8 + 8..11 digits.
 */
type Row = Record<string, string | null>;
const ACTIVE = Prisma.sql`(a.kd_group IN (${Prisma.join([...LEGACY_ACTIVE_GROUPS])}) AND a.status_pot_wajib > 0 AND a.status_anggota = 'AKTIVE')`;
const VALID_WA = Prisma.sql`(REGEXP_REPLACE(COALESCE(a.no_telp, ''), '[ ().+-]', '') REGEXP '^(62|0)?8[0-9]{8,11}$')`;
const COLUMNS = Prisma.sql`CAST(a.id AS CHAR) AS id, CAST(a.nik_kar AS CHAR) AS nik, CAST(a.nama_kar AS CHAR) AS name, CAST(a.bagian AS CHAR) AS section,
  CAST(a.lokasi AS CHAR) AS location, CAST(a.no_telp AS CHAR) AS phone`;

function where(filter: WajibLinkFilter): Prisma.Sql {
  const parts: Prisma.Sql[] = [ACTIVE];
  if (filter.q) parts.push(Prisma.sql`(a.nik_kar = ${filter.q} OR a.nama_kar LIKE ${`%${filter.q.replace(/[\\%_]/g, (m) => '\\' + m)}%`})`);
  if (filter.section) parts.push(Prisma.sql`a.bagian = ${filter.section}`);
  if (filter.location) parts.push(Prisma.sql`a.lokasi = ${filter.location}`);
  if (filter.validOnly) parts.push(VALID_WA);
  return Prisma.join(parts, ' AND ');
}
const toRow = (r: Row): WajibLinkRow => ({ id: Number(r.id), name: (r.name ?? '').trim(), nik: (r.nik ?? '').trim(), section: r.section?.trim() || null,
  location: r.location?.trim() || null, phone: r.phone?.trim() || null, wajibAmount: null });

export class PrismaKosipaWajibLinkReader implements WajibLinkReader {
  private readonly db: PrismaClient;
  constructor(db: PrismaClient) { this.db = db; }

  async list(filter: WajibLinkFilter, limit: number, offset: number) {
    const w = where(filter);
    const [[counts], rows] = await Promise.all([
      this.db.$queryRaw<{ total: bigint | number; valid: bigint | number | null }[]>(Prisma.sql`SET STATEMENT max_statement_time=10 FOR
        SELECT COUNT(*) AS total, SUM(${VALID_WA}) AS valid FROM m_anggota a WHERE ${w}`),
      this.db.$queryRaw<Row[]>(Prisma.sql`SET STATEMENT max_statement_time=10 FOR
        SELECT ${COLUMNS} FROM m_anggota a WHERE ${w} ORDER BY a.nama_kar, a.id LIMIT ${Math.min(50, limit)} OFFSET ${Math.max(0, offset)}`),
    ]);
    const items = rows.map(toRow);
    // Active Simpanan Wajib deduction of the page's members only (status 1 rows of a WAJIB type).
    if (items.length) {
      const amounts = await this.db.$queryRaw<Row[]>(Prisma.sql`SELECT CAST(nik_kar AS CHAR) AS nik, CAST(CAST(SUM(COALESCE(potongan_payroll, 0)) AS DECIMAL(24,2)) AS CHAR) AS amount
        FROM m_simpanan_aktif WHERE status = 1 AND jenis_simpanan LIKE '%WAJIB%' AND nik_kar IN (${Prisma.join(items.map((i) => i.nik))}) GROUP BY nik_kar`);
      const byNik = new Map(amounts.map((a) => [a.nik, a.amount]));
      for (const item of items) item.wajibAmount = byNik.get(item.nik) ?? null;
    }
    return { rows: items, total: Number(counts?.total ?? 0), validTotal: Number(counts?.valid ?? 0) };
  }

  async options() {
    const [sections, locations] = await Promise.all([
      this.db.$queryRaw<Row[]>(Prisma.sql`SELECT DISTINCT CAST(a.bagian AS CHAR) AS v FROM m_anggota a WHERE ${ACTIVE} AND a.bagian IS NOT NULL AND a.bagian <> '' ORDER BY v LIMIT 300`),
      this.db.$queryRaw<Row[]>(Prisma.sql`SELECT DISTINCT CAST(a.lokasi AS CHAR) AS v FROM m_anggota a WHERE ${ACTIVE} AND a.lokasi IS NOT NULL AND a.lokasi <> '' ORDER BY v LIMIT 300`),
    ]);
    const clean = (rows: Row[]) => rows.map((r) => (r.v ?? '').trim()).filter((v) => v && v.length <= 60);
    return { sections: clean(sections), locations: clean(locations) };
  }

  async batch(selection: Selection, afterId: number, limit: number) {
    const bounded = Math.max(1, Math.min(500, limit));
    const scope = selection.mode === 'ids'
      ? (selection.ids.length ? Prisma.sql`${ACTIVE} AND a.id IN (${Prisma.join(selection.ids)})` : Prisma.sql`1 = 0`)
      : selection.excluded.length ? Prisma.sql`${where(selection.filter)} AND a.id NOT IN (${Prisma.join(selection.excluded)})` : where(selection.filter);
    const rows = await this.db.$queryRaw<Row[]>(Prisma.sql`SET STATEMENT max_statement_time=10 FOR
      SELECT ${COLUMNS} FROM m_anggota a WHERE ${scope} AND a.id > ${afterId} ORDER BY a.id LIMIT ${bounded}`);
    return rows.map(toRow);
  }
}
