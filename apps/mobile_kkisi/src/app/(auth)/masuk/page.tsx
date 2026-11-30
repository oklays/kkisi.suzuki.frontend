import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { currentMember } from '@/lib/auth/session.server';
import { safeNextPath } from '@/lib/navigation/safe-next';
import { ServiceUnavailableError } from '@/lib/errors/service-errors';
import { Icon } from '@/components/ui/Icon';
import { isWajibLinkNext } from '@/features/deductions/services/wajib-link';

export const dynamic = 'force-dynamic';
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const WAJIB_PREVIEW = {
  title: 'Kenaikan Simpanan Wajib',
  description: 'Lihat potongan Simpanan Wajib Anda saat ini dan ajukan kenaikan melalui aplikasi S-MART KKISI TB2.',
};

/** A WhatsApp share of /simpanan-wajib is fetched without a session and lands here; give that link its own preview text. */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const next = (await searchParams).next;
  const wajib = isWajibLinkNext(typeof next === 'string' ? next : null);
  let metadataBase: URL | undefined;
  try { metadataBase = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN) : undefined; } catch { metadataBase = undefined; }
  const preview = wajib ? WAJIB_PREVIEW : { title: 'Masuk', description: 'Masuk ke aplikasi anggota Koperasi Karyawan KKISI Tambun 2.' };
  return {
    title: preview.title,
    description: preview.description,
    metadataBase,
    openGraph: {
      type: 'website', locale: 'id_ID', siteName: 'S-MART KKISI TB2', title: preview.title, description: preview.description,
      images: [{ url: '/images/logo-landscape.png', width: 640, height: 222, alt: 'S-MART KKISI Tambun 2' }],
    },
  };
}

const REASONS: Record<string, string> = {
  'pin-locked': 'PIN salah terlalu sering. Demi keamanan, silakan masuk kembali.',
  expired: 'Sesi berakhir. Silakan masuk kembali.',
  'logged-out': 'Kamu sudah keluar dari aplikasi.',
};

export default async function MasukPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : null);
  let signedIn = false;
  try { signedIn = (await currentMember()) !== null; } catch (e) { if (!(e instanceof ServiceUnavailableError)) throw e; }
  if (signedIn) redirect(next);
  const reason = typeof params.reason === 'string' ? REASONS[params.reason] : undefined;
  const fromWajibLink = isWajibLinkNext(next);
  return (
    <div className="app formpage authpage" data-screen="masuk">
      <header className="masuk-hero">
        <div className="masuk-brand-wrap">
          <div className="brand">
            <Image className="landscape-logo" src="/images/logo-landscape.png" width={640} height={222} alt="S-MART KKISI Tambun 2" priority />
          </div>
          <p className="masuk-tagline">Bersama Membangun Kesejahteraan</p>
        </div>
        <div className="masuk-illustration">
          <picture>
            <source srcSet="/images/kkisi-login-illustration.webp" type="image/webp" />
            <img
              src="/images/kkisi-login-illustration.png"
              width={615}
              height={216}
              alt="Ilustrasi toko, kasir, dan layanan Koperasi S-MART KKISI TB2"
              fetchPriority="high"
              decoding="async"
            />
          </picture>
        </div>
      </header>
      <main id="main" className="content">
        <div className="auth-intro">
          <h1 id="page-title" tabIndex={-1}>Selamat datang kembali</h1>
          <p>Masuk untuk mengakses layanan koperasi Anda.</p>
        </div>
        {fromWajibLink ? <p className="masuk-context" data-testid="wajib-link-context"><Icon name="document" /><span><strong>Kenaikan Simpanan Wajib.</strong> Masuk dengan akun S-MART Anda untuk melihat potongan Simpanan Wajib saat ini dan mengajukan kenaikan.</span></p> : null}
        {reason ? <p className="note masuk-reason" role="status">{reason}</p> : null}
        <LoginForm next={next} />
      </main>
    </div>
  );
}
