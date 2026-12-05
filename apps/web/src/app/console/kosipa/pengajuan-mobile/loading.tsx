import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';

export default function LoadingMemberRequests() {
  return <div className="console-page">
    <PageBreadcrumbs />
    <div className="console-page-head"><h1>Pengajuan Anggota</h1></div>
    <div className="console-section" role="status" aria-busy="true">Memuat pengajuan…</div>
  </div>;
}
