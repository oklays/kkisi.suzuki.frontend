import {loadStagingConfig} from '@/infrastructure/public-savings/security';
import { notFound } from 'next/navigation';
import ConsoleWorkbench from '@/components/public-savings/ConsoleWorkbench';
import '@/components/public-savings/console-workbench.css';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { publicSavingsConsoleEnabled, publicSavingsProductionEnabled } from '@/features/public-savings/flags';
import { createPublicSavingsOperatorAuthorizer, loadPublicSavingsOperatorPolicy } from '@/infrastructure/public-savings/operator-authorization';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Link pengajuan simpanan · KOSIPA · KKISI TB2', robots: { index: false, follow: false } };

export default async function PublicSavingsManagementPage() {
  if (!consoleEnabled() || !publicSavingsConsoleEnabled()) notFound();
  const auth = await requireConsoleSession({ next: '/console/kosipa/simpanan-sukarela' });
  if (auth.kind !== 'ok') return <p role="alert">Layanan otorisasi belum tersedia.</p>;
  let allowed = false;
  let unavailable = false;
  let csrfToken = '';
  try {
    const policy = await loadPublicSavingsOperatorPolicy();
    // Page guard already validated the real session and resolved these capabilities on the server.
    const authorize = createPublicSavingsOperatorAuthorizer({ policy, guard: async () => ({ ok: true, ctx: auth.ctx }), capabilities: async () => auth.capabilities });
    const result = await authorize(new Request('http://localhost/console/kosipa/simpanan-sukarela'), 'VIEW_SUBMISSIONS');
    allowed = 'actor' in result;
    if (allowed) csrfToken = auth.services.keys.csrfToken(auth.ctx.sidHash);
  } catch { unavailable = true; }
  if (unavailable) return <p role="alert">Konfigurasi akses link pengajuan simpanan belum tersedia.</p>;
  if (!allowed) return <p role="alert">Akses link pengajuan simpanan tidak tersedia untuk akun ini.</p>;
  if (publicSavingsProductionEnabled()) return <ConsoleWorkbench csrfToken={csrfToken} mode="PRODUCTION" />;
  const config=await loadStagingConfig();
  return <ConsoleWorkbench csrfToken={csrfToken} mode={config.mode} />;
}
