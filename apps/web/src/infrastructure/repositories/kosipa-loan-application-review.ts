import { Prisma } from '@prisma/client';
import { nikLookupKeys } from '@koperasi/domain/kosipa';
import { decimalSen } from '@koperasi/domain/kosipa/member-request';
import { rupiahFromSen } from '@koperasi/domain/money/rupiah';
import { resolveLoanReviewPolicy, type LoanReviewLimits, type LoanReviewTerms } from '@koperasi/domain/kosipa/loan-application-review';
import type { ActiveLoanObligation, LoanReviewRecord, MemberRequestRow } from '@koperasi/application/kosipa/commands/member-request';

const QUERY_LIMIT = Prisma.sql`SET STATEMENT max_statement_time=5 FOR`;
const amount = (column: Prisma.Sql) => Prisma.sql`CAST(CAST(${column} AS DECIMAL(24,2)) AS CHAR)`;

type TermsRow = Omit<LoanReviewTerms, 'active'> & { active: string | null; funding: string | null; dueDay: number | null; name: string; code: string };
type LimitsRow = Omit<LoanReviewLimits, 'active'> & { active: number | null };

async function readCurrentObligations(tx: Prisma.TransactionClient, keys: string[]) {
  const headers = await tx.$queryRaw<(Omit<ActiveLoanObligation, 'outstanding' | 'remaining'> & { id: number })[]>`${QUERY_LIMIT}
    SELECT id, doc_no AS docNo, jenis_pinjaman AS product, ${amount(Prisma.sql`plan_pinjaman`)} AS amount,
      ${amount(Prisma.sql`plan_angsuran`)} AS installment
    FROM trans_pinjaman WHERE nik IN (${Prisma.join(keys)}) AND doc_status = 'APPROVED' AND status_bayar = 'BELUM LUNAS'
    ORDER BY doc_date DESC, id DESC`;
  const docs = [...new Set(headers.flatMap(header => header.docNo ? [header.docNo] : []))];
  const schedules = docs.length ? await tx.$queryRaw<{ docNo: string; remaining: bigint; outstanding: string | null; known: bigint }[]>`${QUERY_LIMIT}
    SELECT doc_no AS docNo, COUNT(*) AS remaining, ${amount(Prisma.sql`SUM(pokok_cicilan)`)} AS outstanding, COUNT(pokok_cicilan) AS known
    FROM trans_pinjaman_dtl WHERE doc_no IN (${Prisma.join(docs)}) AND nik_kar IN (${Prisma.join(keys)}) AND status_cicilan = 'Belum Bayar'
    GROUP BY doc_no` : [];
  const byDoc = new Map(schedules.map(row => [row.docNo, row]));
  const counts = new Map<string, number>();
  for (const header of headers) counts.set(header.docNo, (counts.get(header.docNo) ?? 0) + 1);
  const activeLoans = headers.map(({ docNo, product, amount, installment }) => {
    const schedule = counts.get(docNo) === 1 ? byDoc.get(docNo) : undefined;
    return { docNo, product, amount, installment, outstanding: schedule && schedule.known === schedule.remaining ? schedule.outstanding : null,
      remaining: schedule ? Number(schedule.remaining) : null };
  });
  // Legacy takes the running installment from every active header, including those with no visible schedule.
  let sum = BigInt(0);
  let known = true;
  for (const header of headers) {
    if (header.installment === null) known = false;
    else sum += BigInt(decimalSen(header.installment));
    if (!header.docNo || counts.get(header.docNo) !== 1) known = false;
  }
  return { activeLoans, existingMonthly: known ? rupiahFromSen(sum) : null };
}

export async function readLoanReviewFacts(tx: Prisma.TransactionClient, row: MemberRequestRow, canReadPayroll: boolean): Promise<Omit<LoanReviewRecord, 'row' | 'canReject' | 'writerConfigured'>> {
  const [request] = await tx.$queryRaw<{ disbursement: string | null; salary: string | null; rejectionBy: string | null; attachments: string[] | string }[]>`${QUERY_LIMIT}
    SELECT jenis_pencairan AS disbursement, ${canReadPayroll ? amount(Prisma.sql`gaji`) : Prisma.sql`NULL`} AS salary, ud_usr AS rejectionBy,
      JSON_ARRAY(foto_ktp IS NOT NULL AND foto_ktp <> '', foto_slip_gaji IS NOT NULL AND foto_slip_gaji <> '', foto_npwp IS NOT NULL AND foto_npwp <> '',
        foto_kk IS NOT NULL AND foto_kk <> '', foto_bukti_biaya_sekolah IS NOT NULL AND foto_bukti_biaya_sekolah <> '', tanda_tangan IS NOT NULL AND tanda_tangan <> '') AS attachments
    FROM trans_pinjaman_pengajuan WHERE id = ${row.id}`;
  const flags: unknown = typeof request.attachments === 'string' ? JSON.parse(request.attachments) : request.attachments;
  const attachments = ['KTP', 'Slip gaji', 'NPWP', 'Kartu Keluarga', 'Bukti biaya sekolah', 'Tanda tangan'].filter((_, i) => Array.isArray(flags) && Number(flags[i]) === 1);
  const product = row.detail.product ?? '';
  const name = product === 'KASBON 1X POT' || product === 'KASBON >1X POT' ? 'KASBON' : product;
  const termRows = await tx.$queryRaw<TermsRow[]>`${QUERY_LIMIT}
    SELECT jenis_pinjaman_code AS code, jenis_pinjaman_name AS name, jenis_bunga AS method, biaya_bunga AS rate,
      biaya_admin AS admin, biaya_asuransi AS insurance, jenis_pembiayaan AS funding, tgl_tempo AS dueDay,
      CAST(is_active AS CHAR) AS active, CAST(max_pinjaman AS CHAR) AS maxAmount, max_angsuran AS maxMonths
    FROM m_jenis_pinjaman WHERE jenis_pinjaman_code = ${product} OR jenis_pinjaman_name = ${product}`;
  const codeMatches = termRows.filter(term => term.code === product);
  const exact = codeMatches.filter(term => term.name === product && term.active === '1');
  const candidates = row.channel === 'pwa' && exact.length ? exact : codeMatches.length ? codeMatches : termRows;
  const matches = candidates.some(term => term.active === '1') ? candidates.filter(term => term.active === '1') : candidates;
  const terms = matches.length === 1 ? matches[0] : null;
  const limitRows = await tx.$queryRaw<LimitsRow[]>`${QUERY_LIMIT}
    SELECT CAST(min_nominal AS CHAR) AS minAmount, CAST(max_nominal AS CHAR) AS maxAmount,
      min_jw AS minMonths, max_jw AS maxMonths, status AS active FROM m_pinjaman_mobile
    WHERE jenis_pinjaman = ${name} ORDER BY id LIMIT 2`;
  const limits = limitRows.length === 1 ? { ...limitRows[0], active: Number(limitRows[0].active) === 1 } : null;
  const policy = resolveLoanReviewPolicy(product, limits, matches.map(term => ({ ...term, active: term.active === '1' })));

  let keys: string[] = [];
  try { keys = nikLookupKeys(row.member.nik); } catch { /* Historical request with no usable member key. */ }
  const members = keys.length ? await tx.$queryRaw<{ status: string | null; salary: string | null }[]>`${QUERY_LIMIT}
    SELECT status_anggota AS status, ${canReadPayroll ? amount(Prisma.sql`gaji`) : Prisma.sql`NULL`} AS salary
    FROM m_anggota WHERE nik_kar IN (${Prisma.join(keys)}) ORDER BY id LIMIT 2` : [];
  const member = members.length === 1 ? members[0] : null;
  const obligations = member ? await readCurrentObligations(tx, keys) : { activeLoans: null, existingMonthly: null };
  const loans = row.detail.converted && keys.length ? await tx.$queryRaw<NonNullable<LoanReviewRecord['resultingLoan']>[]>`${QUERY_LIMIT}
    SELECT doc_no AS docNo, doc_status AS status, ${amount(Prisma.sql`plan_pinjaman`)} AS amount, plan_jangka_waktu AS months,
      ${amount(Prisma.sql`plan_angsuran`)} AS installment, jenis_suku_bunga AS method, CAST(biaya_suku_bunga AS CHAR) AS rate,
      CAST(biaya_admin_persen AS CHAR) AS admin, CAST(biaya_asuransi_persen AS CHAR) AS insurance,
      status_roll_over AS rollover, type_pencairan AS disbursement
    FROM trans_pinjaman WHERE doc_no = ${row.docNo} AND nik IN (${Prisma.join(keys)}) ORDER BY id LIMIT 2` : [];
  return { ...obligations, policy, funding: terms?.funding ?? null, dueDay: terms?.dueDay ?? null, salary: member?.salary ?? null,
    originalSalary: request.salary, memberState: !member ? 'unverified' : member.status === 'AKTIVE' ? 'active' : 'inactive',
    disbursement: request.disbursement, rejectionBy: row.status === 'REJECTED' ? request.rejectionBy : null,
    resultingLoan: loans.length === 1 ? loans[0] : null, attachments };
}
