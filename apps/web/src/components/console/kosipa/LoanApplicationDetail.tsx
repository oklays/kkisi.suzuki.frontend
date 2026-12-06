'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { ArrowLeft, Calculator, CalendarDays, Check, CircleX, Clock3, CreditCard, FileText, Layers, Printer, RotateCcw, UserRound, X, type LucideIcon } from 'lucide-react';
import type { LoanApplicationReview } from '@koperasi/application/kosipa/commands/member-request';
import type { LoanReviewInput, LoanReviewSimulation } from '@koperasi/domain/kosipa/loan-application-review';
import { rupiahFromSen } from '@koperasi/domain/money/rupiah';
import { CurrencyInput } from '@/components/money/CurrencyInput';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import { FinancialTable } from './KosipaUI';
import { postJson, DEPOSIT_RETRY_SAME_KEY } from './deposit-ui';
import { REQUEST_MESSAGES } from './MemberRequestActions';
import { REQUEST_CHANNEL_LABELS, requestAmount, requestStatus } from './member-request-display';

const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });
const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (raw: string | null | undefined) => {
  const value = Date.parse(`${raw?.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(value) ? dateFormat.format(value) : '—';
};
const money = (sen: number | null) => requestAmount(sen === null || !Number.isSafeInteger(sen) ? null : rupiahFromSen(sen));
const percent = (basisPoints: number | null | undefined) => basisPoints == null ? '—' : `${rateFormat.format(basisPoints / 100)}%`;
const months = (value: number | null | undefined) => value ? `${value} bulan` : '—';
const STATUS_ICONS: Record<string, LucideIcon> = { OPEN: Clock3, POSTING: FileText, APPROVED: Check, REJECTED: CircleX };

function Section({ id, icon: Icon, title, children }: { id: string; icon: LucideIcon; title: string; children: ReactNode }) {
  return <section className="loan-review-card" aria-labelledby={id}>
    <h2 id={id}><span className="loan-review-icon"><Icon size={18} aria-hidden="true" /></span>{title}</h2>
    {children}
  </section>;
}

function Facts({ values }: { values: readonly (readonly [string, ReactNode])[] }) {
  return <dl className="loan-review-facts">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

function SummaryItem({ icon: Icon, label, value, note }: { icon: LucideIcon; label: string; value: ReactNode; note?: ReactNode }) {
  return <div><span className="loan-review-icon"><Icon size={21} aria-hidden="true" /></span><div><dt>{label}</dt><dd>{value ?? '—'}</dd>{note}</div></div>;
}

function Schedule({ result }: { result: Extract<LoanReviewSimulation, { ok: true }> }) {
  const { schedule } = result;
  return <section className="loan-review-schedule" aria-labelledby="repayment-heading">
    <h3 id="repayment-heading">Jadwal Angsuran</h3>
    <FinancialTable label="Jadwal angsuran simulasi" columns={[
      { label: 'Ke' }, { label: 'Pokok', numeric: true }, { label: 'Jasa', numeric: true }, { label: 'Angsuran', numeric: true }, { label: 'Sisa pokok', numeric: true },
    ]}>
      <tbody>{schedule.rows.map(item => <tr key={item.no}>
        <th scope="row">{item.no}</th><td className="num">{money(item.principalSen)}</td><td className="num">{money(item.interestSen)}</td>
        <td className="num">{money(item.totalSen)}</td><td className="num">{money(item.balanceAfterSen)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{money(schedule.totalPrincipalSen)}</td><td>{money(schedule.totalInterestSen)}</td>
        <td>{money(schedule.totalSen)}</td><td>{money(0)}</td></tr></tfoot>
    </FinancialTable>
  </section>;
}

function Payroll({ result, canReadPayroll, converted }: { result: Extract<LoanReviewSimulation, { ok: true }>; canReadPayroll: boolean; converted: boolean }) {
  const payroll = result.payroll;
  const { limitSen, projectedSen, salarySen, existingSen } = payroll ?? { limitSen: null, projectedSen: null, salarySen: null, existingSen: null };
  const usage = limitSen && projectedSen !== null ? projectedSen / limitSen : null;
  const over = usage !== null && usage > 1;
  return <section className="loan-review-payroll" aria-labelledby="payroll-heading">
    <h3 id="payroll-heading">Analisis Potongan Gaji</h3>
    {payroll ? <>
      <div className="loan-payroll-total"><span>Estimasi potongan pinjaman</span><strong>{money(projectedSen)}</strong></div>
      <Facts values={[
        ['Gaji anggota', money(salarySen)], ['Angsuran pinjaman berjalan', money(existingSen)], ['Angsuran baru (bulan pertama)', money(result.schedule.rows[0].totalSen)],
        ['Acuan gaji × 70%', money(limitSen)], ['Selisih terhadap acuan', limitSen === null || projectedSen === null ? '—' : money(limitSen - projectedSen)],
        ['Persentase terhadap gaji', projectedSen !== null && salarySen ? `${decimal.format(projectedSen / salarySen * 100)}%` : '—'],
      ]} />
      {usage !== null ? <><progress max={100} value={Math.min(usage * 100, 100)} data-over={over} aria-label="Estimasi potongan terhadap acuan gaji" />
        <p className="loan-review-note">{over ? 'Melebihi acuan 70% gaji.' : 'Dalam acuan 70% gaji.'} Acuan ini bersifat informatif.</p></>
        : <p className="loan-review-note">Perbandingan tersedia jika gaji dan angsuran berjalan dapat diverifikasi.</p>}
    </> : <p className="loan-review-note">{!canReadPayroll ? 'Akses Payroll diperlukan untuk melihat gaji dan analisis potongan.' : converted ? 'Dokumen sudah tercatat. Angsuran berjalan tersedia di Kartu Pinjaman Aktif.' : 'Data potongan belum tersedia.'}</p>}
  </section>;
}

export function LoanApplicationDetail({ review, listHref, csrfToken, canExport, processingHref }: {
  review: LoanApplicationReview; listHref: string; csrfToken: string; canExport: boolean; processingHref: string | null;
}) {
  const { row, policy, initial, resultingLoan } = review;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [draft, setDraft] = useState(initial);
  const [calculation, setCalculation] = useState(review.simulation.ok ? { input: initial, result: review.simulation } : null);
  const [validation, setValidation] = useState(review.simulation.ok ? null : review.simulation);
  const [calculating, setCalculating] = useState(false);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejected, setRejected] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const processDialog = useRef<HTMLDialogElement>(null);
  const rejectAttempt = useRef<{ reason: string; key: string } | null>(null);
  const simulationVersion = useRef(0);
  const result = calculation?.result;
  const stale = calculation !== null && (calculation.input.amount !== draft.amount || calculation.input.months !== draft.months);
  const open = row.status === 'OPEN' && !rejected;
  const status = rejected ? 'REJECTED' : row.status;
  const StatusIcon = STATUS_ICONS[status ?? ''] ?? FileText;
  const editable = review.canEdit && open;
  const showProcess = open && !row.detail.converted;
  const processHelp = !review.canOpenLegacy ? 'Konfirmasi melalui KOSIPA Lama tidak tersedia untuk pengajuan ini.'
    : 'Tombol ini memerlukan akses Posting dan tautan KOSIPA Lama yang aktif.';

  function updateDraft(next: LoanReviewInput) {
    simulationVersion.current += 1;
    setCalculating(false);
    setSimulationError(null);
    setValidation(null);
    setDraft(next);
  }

  async function calculate(input: LoanReviewInput) {
    const version = ++simulationVersion.current;
    setCalculating(true);
    setSimulationError(null);
    const response = await postJson(`/api/kosipa/member-requests/loan/${row.id}/simulation`, csrfToken, input);
    if (version !== simulationVersion.current) return;
    setCalculating(false);
    if (response.ok) {
      const outcome = response.data as LoanReviewSimulation;
      if (outcome.ok) { setCalculation({ input, result: outcome }); setValidation(null); }
      else setValidation(outcome);
    } else setSimulationError(REQUEST_MESSAGES[response.code] ?? 'Simulasi belum dapat dimuat. Muat ulang halaman atau coba lagi.');
  }

  async function reject() {
    const trimmed = reason.trim();
    if (!review.canReject || !open || rejecting || trimmed.length < 5 || trimmed.length > 200) return;
    setRejecting(true);
    setRejectError(null);
    if (rejectAttempt.current?.reason !== trimmed) rejectAttempt.current = { reason: trimmed, key: crypto.randomUUID() };
    const response = await postJson(`/api/kosipa/member-requests/loan/${encodeURIComponent(row.docNo)}/reject`, csrfToken,
      { reason: trimmed, expectedVersion: row.version, idempotencyKey: rejectAttempt.current.key });
    setRejecting(false);
    if (!DEPOSIT_RETRY_SAME_KEY.has(response.code)) rejectAttempt.current = null;
    if (!response.ok) { setRejectError(REQUEST_MESSAGES[response.code] ?? 'Penolakan belum dapat diproses.'); return; }
    setRejected(true);
    modal.current?.close();
    startRefresh(() => router.refresh());
  }

  const active = review.activeLoans;
  const reportHref = resultingLoan && ['POSTING', 'APPROVED'].includes(resultingLoan.status ?? '')
    ? `/api/kosipa/loans/${encodeURIComponent(resultingLoan.docNo)}/pdf` : null;
  return <div className="console-page loan-review">
    <PageBreadcrumbs tail={[{ label: 'Pengajuan Pinjaman', href: listHref }, { label: 'Detail Pengajuan' }]} />
    <header className="loan-review-header">
      <span className="loan-review-icon loan-review-title-icon"><FileText size={30} aria-hidden="true" /></span>
      <div className="loan-review-title"><h1>Detail Pengajuan Pinjaman</h1><p>Informasi lengkap dan simulasi pengajuan pinjaman anggota.</p></div>
      <Image className="loan-review-art" src="/illustrations/member-requests.webp" alt="" width={86} height={53} />
      <div className="loan-review-buttons">
        <Link className="loan-review-button" href={`${listHref}#loan-request-${row.id}`}><ArrowLeft size={16} aria-hidden="true" />Kembali</Link>
        {canExport && reportHref && <a className="loan-review-button loan-review-outline" href={reportHref}><Printer size={16} aria-hidden="true" />Cetak Kartu Pinjaman</a>}
        {showProcess && <button type="button" className="loan-review-button loan-review-primary" disabled={!processingHref}
          aria-haspopup="dialog" aria-describedby={processingHref ? undefined : 'loan-process-help'} onClick={() => processDialog.current?.showModal()}>
          <Check size={16} aria-hidden="true" />Proses Pengajuan
        </button>}
      </div>
    </header>
    <dl className="loan-review-banner" aria-label="Ringkasan pengajuan">
      <SummaryItem icon={FileText} label="No. Pengajuan" value={row.docNo || null} />
      <SummaryItem icon={CalendarDays} label="Tanggal Pengajuan" value={date(row.docDate)} />
      <SummaryItem icon={UserRound} label="Anggota" value={row.member.name || null} note={row.member.nik && <small>NIK {row.member.nik}</small>} />
      <SummaryItem icon={Layers} label="Jenis Pinjaman" value={row.detail.product} />
      <div><div><dt className="console-visually-hidden">Status</dt><dd className="loan-review-badge" data-status={status}><StatusIcon size={16} aria-hidden="true" />{requestStatus(status)}</dd></div></div>
    </dl>
    <div className="loan-review-grid">
      <Section id="loan-information" icon={FileText} title="Informasi Pengajuan">
        <div className="loan-review-information">
          <section><h3>Informasi Anggota</h3><Facts values={[
            ['NIK', row.member.nik || null], ['Nama', row.member.name || null], ['Bagian', row.member.section],
            ...(review.canReadPayroll ? [['Gaji', requestAmount(review.salary)], ...(review.originalSalary ? [['Gaji pada pengajuan', requestAmount(review.originalSalary)]] : [])] as [string, string][] : []),
            ['Status anggota', review.memberState === 'active' ? 'Aktif' : review.memberState === 'inactive' ? 'Tidak aktif' : 'Belum terverifikasi'],
          ]} /></section>
          <section><h3>Detail Pinjaman</h3><Facts values={[
            ['Jenis pinjaman', row.detail.product], ['Pembiayaan', review.funding], ['Jenis suku bunga', policy?.method],
            ['Jasa per bulan', percent(policy?.rateBp)], ['Biaya admin', percent(policy?.adminBp)], ['Biaya asuransi', percent(policy?.insuranceBp)],
          ]} /></section>
          <section><h3>Nilai &amp; Tenor Awal</h3><Facts values={[
            ['Jumlah pengajuan', <strong className="loan-review-accent" key="amount">{requestAmount(row.detail.amount)}</strong>], ['Tenor', months(row.detail.months)],
            ['Tgl. tempo dari master', review.dueDay || null], ['Rollover', resultingLoan?.rollover ?? '—'],
          ]} /></section>
          <section><h3>Metode &amp; Keterangan</h3><Facts values={[
            ['Metode pencairan', review.disbursement], ['Kanal pengajuan', REQUEST_CHANNEL_LABELS[row.channel]], ['Keterangan', row.detail.purpose],
            ...(review.attachments.length ? [['Lampiran tercatat', review.attachments.join(', ')]] as [string, string][] : []),
          ]} /></section>
        </div>
      </Section>
      <Section id="loan-simulation" icon={Calculator} title="Simulasi Pinjaman">
        <p className="loan-review-intro">Hitung angsuran dan total kewajiban berdasarkan nominal dan tenor yang diajukan.</p>
        <form className="loan-review-form" onSubmit={event => { event.preventDefault(); void calculate(draft); }} aria-busy={calculating}>
          <div className="loan-review-fields">
            <div><label htmlFor="review-amount">Nominal Pinjaman</label><CurrencyInput id="review-amount" value={draft.amount} required readOnly={!editable} allowDecimals={false}
              maxIntegerDigits={15} aria-invalid={validation?.field === 'amount'}
              onValueChange={amount => updateDraft({ ...draft, amount })} /></div>
            <div><label htmlFor="review-months">Jangka Waktu (Tenor)</label>{editable && policy ?
              <select id="review-months" value={draft.months} onChange={event => updateDraft({ ...draft, months: Number(event.target.value) })}
                aria-invalid={validation?.field === 'months'}>
                {(draft.months < policy.minMonths || draft.months > policy.maxMonths) && <option value={draft.months}>{months(draft.months)} · di luar ketentuan</option>}
                {Array.from({ length: policy.maxMonths - policy.minMonths + 1 }, (_, index) => policy.minMonths + index).map(value => <option key={value} value={value}>{months(value)}</option>)}
              </select> : <input id="review-months" value={months(draft.months)} readOnly />}</div>
            <div className="loan-review-product"><label htmlFor="review-product">Jenis Pinjaman</label><input id="review-product" value={row.detail.product || '—'} readOnly /></div>
          </div>
          <div className="loan-review-fields loan-review-policy-fields">
            <div><label htmlFor="review-method">Jenis Suku Bunga</label><input id="review-method" value={policy?.method ?? '—'} readOnly /></div>
            <div><label htmlFor="review-rate">Jasa (%)</label><input id="review-rate" value={percent(policy?.rateBp)} readOnly /></div>
            <div><label htmlFor="review-admin">Biaya Admin (%)</label><input id="review-admin" value={percent(policy?.adminBp)} readOnly /></div>
            <div><label htmlFor="review-insurance">Biaya Asuransi (%)</label><input id="review-insurance" value={percent(policy?.insuranceBp)} readOnly /></div>
            <div><label htmlFor="review-due">Tgl. Tempo</label><input id="review-due" value={review.dueDay || '—'} readOnly /></div>
          </div>
          <div className="loan-review-buttons loan-review-calculate">
            {editable && <button className="loan-review-button" type="button" onClick={() => { updateDraft(initial); void calculate(initial); }} disabled={calculating}><RotateCcw size={15} aria-hidden="true" />Reset Simulasi</button>}
            <button className="loan-review-button loan-review-primary" disabled={calculating || !policy} type="submit"><Calculator size={15} aria-hidden="true" />{calculating ? 'Menghitung…' : 'Hitung Simulasi'}</button>
          </div>
        </form>
        <div role="status" aria-live="polite">{stale && <p className="loan-review-callout">Parameter berubah. Hitung ulang untuk memperbarui hasil.</p>}</div>
        {simulationError && <p className="loan-review-callout" role="alert">{simulationError}</p>}
        {validation && <p className="loan-review-callout" role="status">{validation.message}</p>}
        {result && <div className="loan-review-results" data-stale={stale || Boolean(validation || simulationError)}>
          <dl className="loan-review-metrics" aria-label={stale || validation || simulationError ? 'Ringkasan simulasi sebelumnya' : 'Ringkasan simulasi'}>
            <div><dt>Angsuran bulan pertama</dt><dd>{money(result.schedule.rows[0].totalSen)}</dd></div>
            <div><dt>Total pembayaran angsuran</dt><dd>{money(result.schedule.totalSen)}</dd></div>
            <div><dt>Total jasa &amp; biaya</dt><dd>{result.adminSen === null || result.insuranceSen === null ? '—' : money(result.schedule.totalInterestSen + result.adminSen + result.insuranceSen)}</dd></div>
          </dl>
          <div className="loan-review-analysis"><Schedule result={result} /><Payroll result={result} canReadPayroll={review.canReadPayroll} converted={row.detail.converted === true} /></div>
          <details className="loan-review-more"><summary>Rincian Pengajuan</summary><Facts values={[
            ['Pokok pinjaman', money(result.schedule.totalPrincipalSen)], ['Total jasa', money(result.schedule.totalInterestSen)],
            ['Estimasi biaya administrasi', money(result.adminSen)], ['Estimasi biaya asuransi', money(result.insuranceSen)],
            ['Angsuran bulan pertama', money(result.schedule.rows[0].totalSen)], ['Total pembayaran angsuran', money(result.schedule.totalSen)],
          ]} /><p className="loan-review-note">Estimasi biaya dihitung terpisah dari angsuran. Jadwal bertanggal dan pencairan bersih mengikuti proses pinjaman.</p></details>
        </div>}
      </Section>
    </div>
    <Section id="active-loans" icon={CreditCard} title="Kartu Pinjaman Aktif">
      {active?.length ? <>
        <FinancialTable label="Kartu pinjaman aktif anggota" columns={[
          { label: 'No' }, { label: 'Doc. No' }, { label: 'Jenis Pinjaman' }, { label: 'Jumlah Pinjaman', numeric: true },
          { label: 'Angsuran', numeric: true }, { label: 'Sisa Pinjaman', numeric: true }, { label: 'Sisa Cicilan', numeric: true },
        ]}>
          <tbody>{active.map((loan, i) => <tr key={`${loan.docNo}:${i}`}><td>{i + 1}</td><th scope="row">{loan.docNo || '—'}</th><td>{loan.product ?? '—'}</td>
            <td className="num">{requestAmount(loan.amount)}</td><td className="num">{requestAmount(loan.installment)}</td><td className="num">{requestAmount(loan.outstanding)}</td>
            <td className="num">{loan.remaining === null ? '—' : `${loan.remaining} ×`}</td></tr>)}</tbody>
        </FinancialTable>
        <p className="loan-review-note">Total angsuran berjalan {requestAmount(review.existingMonthly)}. Sisa pokok dan cicilan ditampilkan jika jadwal yang belum dibayar tersedia.</p>
      </> : <p className="loan-review-note">{active ? 'Tidak ada pinjaman aktif yang tercatat.' : 'Pinjaman aktif belum dapat ditautkan ke satu anggota.'}</p>}
    </Section>
    <details className="loan-review-card loan-review-more"><summary>Riwayat Pengajuan</summary><Facts values={[
      ['Diajukan', date(row.detail.createdAt ?? row.docDate)], ['Pembaruan terakhir', date(row.detail.updatedAt)], ['Status pencairan tercatat', row.detail.disbursementStatus],
      ...(row.detail.disbursedAt ? [['Tanggal pencairan', date(row.detail.disbursedAt)]] as const : []),
      ...(status === 'REJECTED' ? [['Alasan penolakan', row.detail.rejection ?? (rejected ? reason.trim() : null)], ['Tanggal penolakan', row.detail.updatedAt ? date(row.detail.updatedAt) : null], ['Petugas', review.rejectionBy]] as const : []),
    ]} /></details>
    {resultingLoan && <Section id="resulting-loan" icon={FileText} title={resultingLoan.status === 'APPROVED' ? 'Parameter Pinjaman Disetujui' : 'Dokumen Pinjaman Tercatat'}><Facts values={[
      ['Dokumen', <Link key="document" href={`/console/kosipa/pinjaman/${encodeURIComponent(resultingLoan.docNo)}`}>{resultingLoan.docNo}</Link>],
      ['Status pinjaman', requestStatus(resultingLoan.status)], ['Nominal', requestAmount(resultingLoan.amount)], ['Tenor', months(resultingLoan.months)],
      ['Angsuran', requestAmount(resultingLoan.installment)], ['Jenis suku bunga', resultingLoan.method], ['Jasa (%)', resultingLoan.rate],
      ['Biaya Admin (%)', resultingLoan.admin], ['Biaya Asuransi (%)', resultingLoan.insurance], ['Metode pencairan', resultingLoan.disbursement],
    ]} /></Section>}
    {((open && (review.canReject || (showProcess && !processingHref))) || status === 'REJECTED') && <footer className="loan-review-footer">
      {status === 'REJECTED' ? <p role="status">Pengajuan ditolak.{(row.detail.rejection || rejected) && <> {row.detail.rejection ?? reason.trim()}</>}</p> : <>
        {showProcess && !processingHref && <p id="loan-process-help">{processHelp}</p>}
        {review.canReject && <button className="loan-review-button loan-review-danger" type="button" onClick={() => { setRejectError(null); modal.current?.showModal(); }} disabled={refreshing}>
          <CircleX size={17} aria-hidden="true" />Tolak Pengajuan</button>}
      </>}
    </footer>}
    {showProcess && processingHref && <dialog ref={processDialog} className="loan-review-dialog" aria-labelledby="loan-process-title">
      <header><h2 id="loan-process-title">Proses Pengajuan Pinjaman</h2></header>
      <Facts values={[
        ['No. Pengajuan', row.docNo], ['Nama Anggota', row.member.name], ['Jenis Pinjaman', row.detail.product], ['Nominal Pengajuan', requestAmount(row.detail.amount)],
      ]} />
      <p>Pilih Konfirmasi di KOSIPA Lama untuk membuat dokumen pinjaman berstatus Diproses. Tinjau kembali parameter di sana sebelum mengonfirmasi.</p>
      <div className="loan-review-buttons">
        <button type="button" className="loan-review-button" autoFocus onClick={() => processDialog.current?.close()}>Batal</button>
        <a className="loan-review-button loan-review-primary" href={processingHref} target="_blank" rel="noopener noreferrer" onClick={() => processDialog.current?.close()}>
          Buka KOSIPA Lama
        </a>
      </div>
    </dialog>}
    <dialog ref={modal} className="loan-review-dialog" aria-labelledby="loan-reject-title" onCancel={event => { if (rejecting) event.preventDefault(); }}>
      <form onSubmit={event => { event.preventDefault(); void reject(); }}>
        <header><h2 id="loan-reject-title">Tolak Pengajuan Pinjaman</h2><button className="loan-review-button" aria-label="Tutup" type="button" disabled={rejecting} onClick={() => modal.current?.close()}><X size={17} aria-hidden="true" /></button></header>
        <p>Isi alasan penolakan. Alasan dicatat pada pengajuan dan dapat dilihat oleh anggota.</p>
        <Facts values={[
          ['No. Pengajuan', row.docNo], ['Nama Anggota', row.member.name], ['Jenis Pinjaman', row.detail.product], ['Nominal Pengajuan', requestAmount(row.detail.amount)],
        ]} />
        <label htmlFor="loan-reject-reason">Alasan Penolakan</label>
        <textarea id="loan-reject-reason" required minLength={5} maxLength={200} value={reason} autoFocus disabled={rejecting}
          onChange={event => setReason(event.target.value)} placeholder="Masukkan alasan penolakan pengajuan pinjaman..." />
        {rejectError && <p className="loan-review-callout" role="alert">{rejectError}</p>}
        <div className="loan-review-buttons"><button className="loan-review-button" type="button" disabled={rejecting} onClick={() => modal.current?.close()}>Batal</button>
          <button className="loan-review-button loan-review-danger" type="submit" disabled={rejecting || reason.trim().length < 5}>{rejecting ? 'Memproses…' : 'Tolak Pengajuan'}</button></div>
      </form>
    </dialog>
  </div>;
}
