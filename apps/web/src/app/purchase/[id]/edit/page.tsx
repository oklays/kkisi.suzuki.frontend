import { notFound } from 'next/navigation';
import { PageBreadcrumbs } from '@/components/console/PageBreadcrumbs';
import { PurchaseMessage } from '@/components/purchase/PurchaseDisplay';
import { PurchaseRevisionForm } from '@/components/purchase/PurchaseRevisionForm';
import { requirePagePermission } from '@/infrastructure/auth/page-guard';
import { purchaseStagingWritesAvailable } from '@/infrastructure/purchase/command-availability';
import { readRevisionDraft } from '@/infrastructure/purchase/revision-draft';
import { parsePurchaseId } from '@koperasi/domain/purchase/history';

export const dynamic = 'force-dynamic';

export default async function PurchaseEditPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePagePermission('purchase_view');
  if (auth.kind !== 'ok') return <PurchaseMessage title="Pembelian tidak dapat dibuka" href="/purchase" linkText="Kembali ke Pembelian" />;
  if (!purchaseStagingWritesAvailable() || !await auth.ctx.hasPermission('purchase_edit')) notFound();
  let id: number;
  try { id = parsePurchaseId((await params).id); } catch { notFound(); }
  const draft = await readRevisionDraft(auth.ctx.companyId, id).catch(() => null);
  if (!draft) return <PurchaseMessage title="Dokumen tidak dapat dikoreksi" href={`/purchase/${id}`} linkText="Kembali ke detail" />;
  return <main className="purchase-page">
    <PageBreadcrumbs tail={[{ label: draft.code, href: `/purchase/${id}`, icon: 'detail' }, { label: 'Ubah', icon: 'detail' }]} />
    <header className="purchase-heading"><div><h1>{draft.input.status === 'Received' ? 'Koreksi pembelian' : 'Ubah pembelian'}</h1><p>{draft.code}</p></div></header>
    <PurchaseRevisionForm id={id} draft={draft} csrfToken={auth.services.keys.csrfToken(auth.ctx.sidHash)} scope={`${auth.ctx.companyId}:${auth.ctx.userId}`} />
  </main>;
}
