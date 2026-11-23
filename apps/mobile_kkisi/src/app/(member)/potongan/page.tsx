import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Screen } from '@/components/layout/Screen';
import { PageHeader } from '@/components/layout/PageHeader';
import { Icon } from '@/components/ui/Icon';
import { SheetClose, SheetTrigger } from '@/components/overlay/Sheet';
import { EmptyState, Note, SectionHeading, Skeleton, StatusBadge, UnavailableState } from '@/components/feedback/States';
import { PrivacyToggle, Sensitive } from '@/providers/PrivacyProvider';
import { rupiah4 } from '@/lib/utils/money';
import { getDeductionPeriods } from '@/features/deductions/services/deductions.server';
import { DeductionChangeLink } from '@/features/deductions/components/DeductionChangeLink';
import type { DeductionPeriod } from '@/features/deductions/services/deductions';

export const metadata: Metadata = { title: 'Potongan' };

const GROUP_TONE: Record<string, { tone: string; icon: 'wallet' | 'loan' | 'store' | 'phone' | 'receipt' }> = {
  simpanan: { tone: 'yellow', icon: 'wallet' }, piutang: { tone: 'slate', icon: 'loan' }, kasbon: { tone: 'slate', icon: 'loan' },
  toko: { tone: 'blue', icon: 'store' }, ppob: { tone: 'slate', icon: 'phone' }, lainnya: { tone: 'blue', icon: 'receipt' },
};

function Components({ period }: { period: DeductionPeriod }) {
  return (
    <>
      {period.components.length ? (
        <ul className="list-card" aria-label="Komponen potongan">
          {period.components.map((c) => {
            const g = GROUP_TONE[c.group] ?? GROUP_TONE.lainnya;
            return <li key={c.key} className="component-row"><span className={`component-icon tone-${g.tone}`}><Icon name={g.icon} /></span><span className="component-name">{c.label}</span><strong><Sensitive>{rupiah4(c.amount4)}</Sensitive></strong></li>;
          })}
        </ul>
      ) : <EmptyState compact icon="receipt" title="Belum ada rincian komponen" />}
      {!period.totalMatches ? (
        <Note tone="warning" title="Total tercatat berbeda dari jumlah komponen">
          Jumlah komponen <Sensitive>{rupiah4(period.componentSum4)}</Sensitive>. Total tetap mengikuti catatan payroll koperasi.
        </Note>
      ) : null}
    </>
  );
}

async function DeductionContent() {
  const r = await getDeductionPeriods();
  if (r.state !== 'ok') return <UnavailableState what="Potongan payroll" compact={false} />;
  if (r.data.length === 0) return <EmptyState icon="receipt" title="Belum ada potongan tercatat">Potongan payroll bulanan akan tampil setelah koperasi memproses periode potongan.</EmptyState>;
  const [latest, ...others] = r.data;
  return (
    <>
      <section className="hero" aria-labelledby="total-title">
        <div className="balance-top"><span className="hero-label" id="total-title">Total potongan tercatat · {latest.period}</span><PrivacyToggle what="nominal" /></div>
        <div className="amount"><Sensitive>{rupiah4(latest.total4)}</Sensitive></div>
        <div className="hero-foot"><span>Periode payroll koperasi</span><span className="chip-dark">{latest.status.label}</span></div>
      </section>
      <section aria-labelledby="components-title">
        <SectionHeading id="components-title" title="Rincian komponen" subtitle={latest.period} />
        <Components period={latest} />
      </section>
      {others.length ? (
        <section aria-labelledby="period-title">
          <SectionHeading id="period-title" title="Catatan payroll lainnya" subtitle="Pilih catatan untuk melihat rincian potongannya." />
          <ul className="period-list">
            {others.map((p) => (
              <li key={p.id}>
                <SheetTrigger className="period-card" label={`Lihat rincian potongan payroll ${p.period}${p.reference ? `, ${p.reference}` : ''}`}
                  title={p.period} subtitle="Rincian potongan payroll" content={
                    <>
                      <dl className="dialog-values">
                        {p.reference ? <div><dt>Referensi payroll</dt><dd>{p.reference}</dd></div> : null}
                        <div><dt>Status periode</dt><dd>{p.status.label}</dd></div>
                        <div><dt>Total potongan tercatat</dt><dd><Sensitive>{rupiah4(p.total4)}</Sensitive></dd></div>
                      </dl>
                      <SectionHeading title="Rincian komponen" />
                      <Components period={p} />
                      <SheetClose>Kembali</SheetClose>
                    </>
                  }>
                  <span className="period-icon"><Icon name="calendar" /></span>
                  <span className="period-copy"><strong>{p.period}</strong><StatusBadge tone={p.status.tone}>{p.status.label}</StatusBadge></span>
                  <strong><Sensitive>{rupiah4(p.total4)}</Sensitive></strong>
                  <span className="row-arrow"><Icon name="chevronRight" /></span>
                </SheetTrigger>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export default function PotonganPage() {
  return (
    <Screen name="potongan" nav bottomAction={<DeductionChangeLink />}>
      <PageHeader title="Potongan" subtitle="Rincian potongan anggota" back="/beranda" symbol="receipt" />
      <main id="main" className="content">
        <Suspense fallback={<section className="hero" aria-busy="true"><Skeleton onBlue height={14} width={180} /><Skeleton onBlue height={34} width={170} style={{ marginTop: 10 }} /></section>}><DeductionContent /></Suspense>
        <p className="footnote">Menampilkan hingga 12 catatan payroll terakhir.</p>
      </main>
    </Screen>
  );
}
