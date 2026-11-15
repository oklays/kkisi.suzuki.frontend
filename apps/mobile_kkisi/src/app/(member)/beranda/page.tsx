import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Screen } from '@/components/layout/Screen';
import { HomeHeader } from '@/features/home/components/HomeHeader';
import { AdCarousel } from '@/features/home/components/AdCarousel';
import { CoopGrid, CoopGridSkeleton, LimitCard, LimitCardSkeleton, Reminders, RemindersSkeleton, ServicesGrid } from '@/features/home/components/HomeSections';

export const metadata: Metadata = { title: 'Beranda' };

export default function BerandaPage() {
  return (
    <Screen name="beranda" nav>
      <HomeHeader />
      <main id="main" className="content">
        <AdCarousel />
        <section aria-labelledby="coop-title">
          <div className="section-heading"><h2 id="coop-title">Koperasi kamu</h2></div>
          <Suspense fallback={<CoopGridSkeleton />}><CoopGrid /></Suspense>
        </section>
        <ServicesGrid />
        <Suspense fallback={<LimitCardSkeleton />}><LimitCard /></Suspense>
        <section aria-labelledby="attention-title">
          <div className="section-heading"><h2 id="attention-title">Perlu diperhatikan</h2></div>
          <Suspense fallback={<RemindersSkeleton />}><Reminders /></Suspense>
        </section>
        <p className="footnote">Limit kredit toko dan limit PPOB dihitung dari transaksi bulan ini. SHU mengikuti tahun terakhir yang dibagikan. Nilai resmi tetap mengacu pada catatan koperasi.</p>
      </main>
    </Screen>
  );
}
