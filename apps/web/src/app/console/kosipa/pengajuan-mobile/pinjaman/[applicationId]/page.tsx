import { notFound } from 'next/navigation';
import { KosipaError } from '@koperasi/domain/kosipa';
import { readLoanApplicationReview, type LoanApplicationReview } from '@koperasi/application/kosipa/commands/member-request';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import { FeedbackState } from '@/components/console/kosipa/KosipaUI';
import { KosipaNotice } from '@/components/console/kosipa/KosipaNotice';
import { LoanApplicationDetail } from '@/components/console/kosipa/LoanApplicationDetail';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { legacyLoanProcessingUrl } from '@/infrastructure/console/legacy-loan-processing';
import { kosipaCommandServices } from '@/infrastructure/console/services';
import Link from 'next/link';
import './loan-application.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Detail Pengajuan Pinjaman · KOSIPA · KKISI TB2' };
const LIST = '/console/kosipa/pengajuan-mobile';
const FILTER_KEYS = ['search', 'status', 'month', 'applicationType', 'channel', 'page', 'pageSize'] as const;

export default async function LoanApplicationPage({ params, searchParams }: {
  params: Promise<{ applicationId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!consoleEnabled()) notFound();
  const { applicationId } = await params;
  const search = await searchParams;
  const listQuery = new URLSearchParams({ type: 'loan' });
  for (const key of FILTER_KEYS) if (typeof search[key] === 'string') listQuery.set(key, search[key]);
  const href = `${LIST}?${listQuery}`;
  const auth = await requireConsoleSession({ next: `${LIST}/pinjaman/${encodeURIComponent(applicationId)}?${listQuery}` });
  if (auth.kind !== 'ok') return null;
  const services = kosipaCommandServices();
  if (!services) return <KosipaNotice state="unavailable" />;
  let review: LoanApplicationReview;
  try {
    review = await readLoanApplicationReview(services, { capabilities: auth.capabilities, kosipaUserId: auth.kosipaUserId, userId: auth.ctx.userId, canSwitchBranch: auth.ctx.canSwitchBranch }, applicationId);
  } catch (error) {
    if (error instanceof KosipaError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof KosipaError && error.code === 'FORBIDDEN') return <KosipaNotice state="no-capability" />;
    return <div className="console-page"><PageBreadcrumbs /><FeedbackState kind="error" title="Detail pengajuan belum dapat dimuat"><Link href={href}>Kembali ke Pengajuan Pinjaman</Link></FeedbackState></div>;
  }
  const postingMenu = review.canOpenLegacy && auth.kosipaUserId !== null
    ? await services.directory.loanApplicationPostingMenu(auth.kosipaUserId).catch(() => null)
    : null;
  const processingHref = postingMenu === null ? null : legacyLoanProcessingUrl(review.row.docNo, postingMenu);
  return <LoanApplicationDetail processingHref={processingHref} key={`${review.row.id}:${review.row.version}`} review={review} listHref={href}
    csrfToken={auth.services.keys.csrfToken(auth.ctx.sidHash)} canExport={auth.capabilities.has('kosipa.report.export')} />;
}
