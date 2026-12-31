import { notFound } from 'next/navigation';
import { wajibLinkOptions } from '@koperasi/application/kosipa/wajib-link';
import { ContextNotice, FeedbackState, KosipaPageHeader } from '@/components/console/kosipa/KosipaUI';
import { KosipaNotice } from '@/components/console/kosipa/KosipaNotice';
import { WajibLinkWorkbench } from '@/components/console/kosipa/WajibLinkWorkbench';
import '@/components/console/kosipa/wajib-link.css';
import { requireConsoleSession } from '@/infrastructure/auth/page-guard';
import { consoleEnabled } from '@/infrastructure/console/flags';
import { memberAppLink, wajibLinkPorts } from '@/infrastructure/console/wajib-link';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Link Simpanan Wajib · KOSIPA · KKISI TB2' };

/**
 * Link Simpanan Wajib: one shared link to the PWA Anggota page where members log in and ask for a higher Simpanan Wajib deduction.
 * Share-only (no business write, no per-member token). The page checks its own capability; the sidebar is only a convenience.
 */
export default async function WajibLinkPage() {
  if (!consoleEnabled()) notFound();
  const auth = await requireConsoleSession({ next: '/console/kosipa/simpanan/link-wajib' });
  if (auth.kind !== 'ok') return null;
  if (!auth.capabilities.has('kosipa.savings.view')) return <KosipaNotice state={auth.kosipa === 'linked' || auth.kosipa === 'role' ? 'no-capability' : auth.kosipa} />;
  const link = memberAppLink();
  const canList = auth.capabilities.has('kosipa.member.view');
  const configured = wajibLinkPorts();
  const ports = canList ? configured : null;
  const gatewayOnly = !!configured?.blast?.secureOnly;   // Octopush WA: personal links only, sent by the server
  let options: { sections: string[]; locations: string[] } | null = null;
  if (ports) {
    try { options = await wajibLinkOptions(ports, { userId: auth.ctx.userId, capabilities: auth.capabilities, requestId: 'page' }); } catch { options = null; }
  }
  return (
    <div className="console-page wl-page">
      <KosipaPageHeader editable title={<> Link Simpanan Wajib </>}>
        <p>{gatewayOnly ? 'Kirim link pribadi lewat WhatsApp agar anggota dapat mengajukan kenaikan potongan Simpanan Wajib sendiri.' : 'Bagikan satu link ke aplikasi S-MART agar anggota dapat mengajukan kenaikan potongan Simpanan Wajib sendiri.'}</p>
      </KosipaPageHeader>
      <ContextNotice title="Cara kerja link ini" expandable>
        <ul className="wl-notes">
          {gatewayOnly ? <>
            <li>Setiap anggota mendapat link pribadi tanpa login. Link hanya untuk anggota itu, jadi jangan diteruskan ke orang lain.</li>
            <li>Pengajuan baru terkirim setelah anggota memasukkan kode OTP yang masuk ke WhatsApp miliknya.</li>
          </> : <>
            <li>Link yang sama berlaku untuk semua anggota; tidak ada data pribadi di dalam link.</li>
            <li>Anggota wajib masuk dengan akun S-MART miliknya, lalu melihat potongan Simpanan Wajib aktif sebelum mengajukan nominal baru.</li>
          </>}
          <li>Pengajuan masuk ke KOSIPA dan disetujui atau ditolak di layar pengajuan mobile KOSIPA seperti biasa.</li>
          <li>Kenaikan yang disetujui mulai dipotong bulan berikutnya.</li>
        </ul>
      </ContextNotice>
      {!link
        ? <FeedbackState kind="error" title={<> Link belum dikonfigurasi </>}>
            <p>Alamat aplikasi anggota (MEMBER_APP_ORIGIN) belum diatur di server, jadi link tidak ditampilkan agar tidak terkirim link yang salah.</p>
            <p>Hubungi administrator sistem untuk mengatur alamat aplikasi S-MART Anggota.</p>
          </FeedbackState>
        : <WajibLinkWorkbench link={link} csrfToken={auth.services.keys.csrfToken(auth.ctx.sidHash)} canList={canList && !!ports} gatewayOnly={gatewayOnly}
            canExport={canList && auth.capabilities.has('kosipa.report.export')} options={options} />}
    </div>
  );
}
