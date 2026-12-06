import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';

export default function LoadingLoanApplication() {
  return <div className="console-page"><PageBreadcrumbs />
    <div className="console-page-head"><h1>Detail Pengajuan Pinjaman</h1></div>
    <div className="console-section" role="status" aria-busy="true">Memuat detail pengajuan…</div>
  </div>;
}
