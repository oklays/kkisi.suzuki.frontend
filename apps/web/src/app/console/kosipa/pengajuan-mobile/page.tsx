import Form from 'next/form';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Banknote, ChevronLeft, ChevronRight, CircleCheck, CircleX, Clock3, Coins, Eye, FileText, Link2, RotateCcw, Search, Send, Smartphone, Store, UserRound } from 'lucide-react';
import { listMemberRequests, type MemberRequestList } from '@koperasi/application/kosipa/commands/member-request';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import { FeedbackState, FinancialTable, StatusBadge } from '@/components/console/kosipa/KosipaUI';
import { KosipaNotice } from '@/components/console/kosipa/KosipaNotice';
import { FlashNotice } from '@/components/console/kosipa/FlashNotice';
import { MemberRequestDetailTrigger } from '@/components/console/kosipa/MemberRequestDetailTrigger';
import { REQUEST_CHANNEL_LABELS, REQUEST_STATUS_LABELS, requestAmount, requestDifference, requestMonth, requestStatus } from '@/components/console/kosipa/member-request-display';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { kosipaCommandServices } from '@/infrastructure/console/services';
import './member-requests.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pengajuan Anggota · KOSIPA · KKISI TB2' };

const PATH = '/console/kosipa/pengajuan-mobile';
const TYPE_VIEW = { loan: 'kosipa.loan.view', deduction: 'kosipa.savings.view' } as const;
const TABS = [{ type: 'loan', name: 'Pinjaman', icon: Banknote }, { type: 'deduction', name: 'Simpanan', icon: Coins }] as const;
const CHANNEL_ICONS = { pwa: Smartphone, smartkkisi: Store, 'public-link': Link2 } as const;
const STATUS_ICONS = { OPEN: Clock3, APPROVED: CircleCheck, REJECTED: CircleX, POSTING: Send } as const;
const SUMMARY = [
  { field: 'total', status: 'ALL', name: 'Total Pengajuan', icon: FileText },
  { field: 'open', status: 'OPEN', name: 'Menunggu', icon: Send },
  { field: 'approved', status: 'APPROVED', name: 'Disetujui', icon: CircleCheck },
  { field: 'rejected', status: 'REJECTED', name: 'Ditolak', icon: CircleX },
] as const;

function pageNumbers(page: number, last: number): (number | '…')[] {
  if (last <= 6) return Array.from({ length: last }, (_, i) => i + 1);
  const visible = [1, ...new Set([Math.max(2, page - 1), Math.max(2, Math.min(last - 1, page)), Math.min(last - 1, Math.max(3, page + 1))].filter(i => i < last)), last].sort((a, b) => a - b);
  return visible.flatMap((num, i) => i > 0 && num > visible[i - 1] + 1 ? ['…', num] : [num]);
}

const commonColumns = [{ label: 'No. Pengajuan', minWidth: 140 }, { label: 'Tanggal', minWidth: 84 }, { label: 'Anggota', minWidth: 178 }];
const lastColumns = [{ label: 'Kanal', minWidth: 96 }, { label: 'Status', minWidth: 91 }, { label: 'Aksi', minWidth: 78 }];
const loanColumns = [...commonColumns, { label: 'Jenis Pinjaman', minWidth: 126 }, { label: 'Nominal', numeric: true }, { label: 'Tenor', numeric: true }, { label: 'Keperluan', minWidth: 108 }, ...lastColumns];
const savingColumns = [...commonColumns, { label: 'Jenis Simpanan', minWidth: 104 }, { label: 'Potongan Lama', numeric: true }, { label: 'Potongan Diajukan', numeric: true }, { label: 'Selisih', numeric: true }, { label: 'Periode Dimohonkan', minWidth: 120 }, ...lastColumns];

export default async function MemberRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!consoleEnabled()) notFound();
  const auth = await requireConsoleSession({ next: PATH });
  if (auth.kind !== 'ok') return null;
  const search = await searchParams;
  const one = (key: string) => typeof search[key] === 'string' ? search[key] : undefined;
  const can = (t: 'loan' | 'deduction') => auth.capabilities.has(TYPE_VIEW[t]) && auth.capabilities.has('kosipa.member.view') && (t === 'deduction' || auth.ctx.canSwitchBranch);
  const wanted = one('type') === 'deduction' ? 'deduction' : one('type') === 'loan' ? 'loan' : can('loan') ? 'loan' : 'deduction';
  if (!can(wanted)) return <KosipaNotice state={auth.kosipa === 'linked' || auth.kosipa === 'role' ? 'no-capability' : auth.kosipa} />;
  const services = kosipaCommandServices();
  if (!services) return <KosipaNotice state="unavailable" />;
  let data: MemberRequestList;
  try {
    data = await listMemberRequests(services, { capabilities: auth.capabilities, kosipaUserId: auth.kosipaUserId, userId: auth.ctx.userId, canSwitchBranch: auth.ctx.canSwitchBranch }, {
      type: wanted, status: one('status') ?? 'ALL', month: one('month'), applicationType: one('applicationType'), channel: one('channel'), page: one('page'), pageSize: one('pageSize'), search: one('search'),
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'FORBIDDEN') return <KosipaNotice state="no-capability" />;
    return <div className="console-page"><PageBreadcrumbs /><FeedbackState kind="error" title="Pengajuan belum dapat dimuat"><Link href={PATH}>Coba lagi</Link></FeedbackState></div>;
  }
  const csrfToken = auth.services.keys.csrfToken(auth.ctx.sidHash);
  const { filter, pagination, summary, options } = data;
  const isLoan = filter.type === 'loan';
  const heading = isLoan ? 'Pengajuan Pinjaman' : 'Pengajuan Simpanan';
  const params = {
    type: filter.type, status: filter.status, month: filter.month, applicationType: filter.applicationType ?? '', channel: filter.channel ?? '', search: filter.search ?? '',
    page: String(pagination.page), pageSize: String(pagination.pageSize),
  };
  const href = (overrides: Partial<typeof params> = {}) => PATH + '?' + new URLSearchParams(Object.entries({ ...params, ...overrides }).filter(([, v]) => v));
  const number = new Intl.NumberFormat('id-ID');
  const start = pagination.total ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const end = start ? start + data.rows.length - 1 : 0;

  return (
    <div className="console-page requests-page">
      <PageBreadcrumbs />
      <header className="requests-hero">
        <div className="requests-hero-copy">
          <span className="requests-hero-icon"><FileText aria-hidden="true" size={28} /></span>
          <div>
            <h1 tabIndex={-1}>Pengajuan Anggota</h1>
            <p>Pengajuan pinjaman dan perubahan potongan simpanan yang dikirim anggota dari aplikasi.</p>
            <p>Data dibaca langsung dari tabel pengajuan KOSIPA.</p>
          </div>
        </div>
        <div className="requests-hero-art" aria-hidden="true"><Image alt="" src="/illustrations/member-requests.webp" width={224} height={149} /></div>
        <nav className="requests-tabs" aria-label="Jenis pengajuan">
          {TABS.filter(tab => can(tab.type)).map(({ type, name, icon: Icon }) => <Link key={type} prefetch={false} aria-current={type === filter.type ? 'page' : undefined} href={PATH + '?' + new URLSearchParams({ type, month: filter.month, status: 'ALL' })}><Icon size={19} aria-hidden="true" />{name}</Link>)}
        </nav>
      </header>

      <section className="requests-summary" aria-label="Ringkasan pengajuan">
        {SUMMARY.map(({ field, status, name, icon: Icon }) => (
          <Link key={field} className="requests-metric" data-tone={field} aria-current={filter.status === status ? 'true' : undefined} prefetch={false} href={href({ status, page: '1' })}>
            <span className="requests-metric-icon"><Icon size={22} aria-hidden="true" /></span>
            <span><span className="requests-metric-label">{name}</span><strong>{number.format(summary[field])}</strong> <small>pengajuan</small></span>
          </Link>
        ))}
      </section>

      <section className="requests-list" aria-labelledby="req-list">
        <div className="requests-list-head">
          <h2 id="req-list">{heading}</h2>
          <span className="requests-count">{number.format(pagination.total)} pengajuan</span>
        </div>
        <Form className="requests-filters" action={PATH} aria-label="Filter pengajuan" key={JSON.stringify(params)}>
          <input type="hidden" name="type" value={filter.type} />
          <input type="hidden" name="pageSize" value={pagination.pageSize} />
          <div className="requests-field"><label htmlFor="req-status">Status</label><select id="req-status" name="status" defaultValue={filter.status}>{Object.entries(REQUEST_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <div className="requests-field"><label htmlFor="req-month">Bulan Pengajuan</label><input id="req-month" type="month" name="month" defaultValue={filter.month} required /></div>
          <div className="requests-field"><label htmlFor="req-type">{isLoan ? 'Jenis Pinjaman' : 'Jenis Simpanan'}</label><select id="req-type" name="applicationType" defaultValue={params.applicationType}>
            <option value="">Semua jenis</option>{options.applicationTypes.map(value => <option key={value} value={value}>{value}</option>)}
          </select></div>
          <div className="requests-field"><label htmlFor="req-channel">Kanal</label><select id="req-channel" name="channel" defaultValue={params.channel}>
            <option value="">Semua kanal</option>{options.channels.map(value => <option key={value} value={value}>{REQUEST_CHANNEL_LABELS[value]}</option>)}
          </select></div>
          <div className="requests-field requests-search"><label htmlFor="req-search">No. Pengajuan</label><input id="req-search" name="search" type="search" autoComplete="off" maxLength={50} defaultValue={params.search} placeholder="Cari nomor" /></div>
          <div className="requests-filter-buttons">
            <button type="submit" className="requests-button requests-primary"><Search size={16} aria-hidden="true" />Terapkan</button>
            <Link prefetch={false} className="requests-button" href={PATH + '?' + new URLSearchParams({ type: filter.type, status: 'ALL' })}><RotateCcw size={16} aria-hidden="true" />Reset</Link>
          </div>
        </Form>
        <FlashNotice key={data.rows.map(row => row.id + ':' + row.status).join(',')} />
        {data.rows.length === 0 ? <FeedbackState kind="empty" title="Tidak ada pengajuan"><p>Ubah filter untuk melihat pengajuan lain.</p></FeedbackState> : (
          <div className="requests-table">
            <FinancialTable label={isLoan ? 'Daftar pengajuan pinjaman' : 'Daftar perubahan potongan simpanan'} columns={isLoan ? loanColumns : savingColumns}>
              <tbody>{data.rows.map(row => {
                const delta = isLoan ? null : requestDifference(row.detail.previous, row.detail.requested);
                const ChannelIcon = CHANNEL_ICONS[row.channel];
                const StatusIcon = row.status && Object.hasOwn(STATUS_ICONS, row.status) ? STATUS_ICONS[row.status as keyof typeof STATUS_ICONS] : null;
                return <tr id={isLoan ? `loan-request-${row.id}` : undefined} key={row.id} data-request={row.docNo}>
                  <td className="requests-ref">{row.docNo || '—'}</td>
                  <td className="requests-date">{row.docDate?.slice(0, 10) || '—'}</td>
                  <td><div className="requests-member"><span className="requests-avatar"><UserRound size={16} aria-hidden="true" /></span><span><strong>{row.member.name || '—'}</strong><small>{[row.member.nik, row.member.section].filter(Boolean).join(' · ')}</small></span></div></td>
                  {/* Arrays, not fragments: FinancialTable maps numeric columns by cell index and Children.map does not flatten fragments. */}
                  {isLoan ? [
                    <td key="product">{row.detail.product ?? '—'}</td>,
                    <td key="amount" className="requests-money">{requestAmount(row.detail.amount)}</td>,
                    <td key="months">{row.detail.months ? <span className="requests-date">{row.detail.months} bln</span> : '—'}</td>,
                    <td key="purpose"><span className="requests-purpose" title={row.detail.purpose ?? undefined}>{row.detail.purpose || '—'}</span></td>,
                  ] : [
                    <td key="type">{row.detail.savingsType ?? '—'}</td>,
                    <td key="previous">{requestAmount(row.detail.previous)}</td>,
                    <td key="requested" className="requests-money">{requestAmount(row.detail.requested)}</td>,
                    <td key="delta" data-change={delta?.tone}>{delta?.label}</td>,
                    <td key="effective">{requestMonth(row.detail.effective)}</td>,
                  ]}
                  <td><span className="requests-channel" data-channel={row.channel}><ChannelIcon size={12} aria-hidden="true" />{REQUEST_CHANNEL_LABELS[row.channel]}</span></td>
                  <td>{StatusIcon ? <span className="requests-status" data-status={row.status}><StatusIcon size={13} aria-hidden="true" />{requestStatus(row.status)}</span> : <StatusBadge value={row.status} label={requestStatus(row.status)} />}</td>
                  <td className="requests-row-actions">{isLoan
                    ? <Link prefetch={false} className="requests-icon-button" href={`${PATH}/pinjaman/${row.id}?${new URLSearchParams(Object.entries(params).filter(([, value]) => value))}`}
                      aria-label={`Lihat detail ${row.docNo || 'pengajuan'}`} title="Lihat Detail"><Eye size={17} aria-hidden="true" /></Link>
                    : <MemberRequestDetailTrigger id={row.id} reference={row.docNo} csrfToken={csrfToken} canApprove={row.canApprove} canReject={row.canReject} />}</td>
                </tr>;
              })}</tbody>
            </FinancialTable>
          </div>
        )}
        <footer className="requests-list-footer">
          <p>Menampilkan {number.format(start)}–{number.format(end)} dari {number.format(pagination.total)} pengajuan</p>
          {pagination.pageCount > 1 && <nav aria-label="Halaman pengajuan" className="requests-pagination">
            {pagination.page > 1 && <Link prefetch={false} aria-label="Halaman sebelumnya" href={href({ page: String(pagination.page - 1) })}><ChevronLeft size={17} /></Link>}
            {pageNumbers(pagination.page, pagination.pageCount).map((index, i) => index === '…' ? <span key={'rest-' + i}>…</span> :
              <Link key={index} prefetch={false} aria-current={index === pagination.page ? 'page' : undefined} aria-label={`Halaman ${index}`} href={href({ page: String(index) })}>{index}</Link>)}
            {pagination.page < pagination.pageCount && <Link prefetch={false} aria-label="Halaman berikutnya" href={href({ page: String(pagination.page + 1) })}><ChevronRight size={17} /></Link>}
          </nav>}
          <Form action={PATH} className="requests-page-size" aria-label="Jumlah per halaman" key={pagination.pageSize}>
            {Object.entries(params).filter(([key, value]) => key !== 'pageSize' && key !== 'page' && value).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
            <label htmlFor="req-page-size">Pengajuan per halaman</label><select id="req-page-size" name="pageSize" defaultValue={pagination.pageSize}>{[10, 20, 50, 100].map(size => <option key={size}>{size}</option>)}</select>
            <button className="requests-button" type="submit">Tampilkan</button>
          </Form>
        </footer>
      </section>
    </div>
  );
}
