import { Icon } from '@/components/ui/Icon';
import { rupiahSen } from '@/lib/utils/money';

/** First thing a member sees from the share link: the Simpanan Wajib deduction active today, large and in the accent colour. */
export function WajibDeductionHero({ name, section, monthlySen, since, effective }: { name: string; section: string | null; monthlySen: number; since: string | null; effective: string }) {
  return (
    <section className="wajib-hero" aria-labelledby="wajib-hero-label">
      <p className="wajib-hero-member">{name}{section ? <span> · {section}</span> : null}</p>
      <h2 id="wajib-hero-label" className="wajib-hero-label">Potongan Simpanan Wajib Anda saat ini</h2>
      <p className="wajib-hero-amount" data-testid="wajib-current-amount">{rupiahSen(monthlySen)}</p>
      <p className="wajib-hero-meta">per bulan · dipotong dari payroll{since ? ` · aktif sejak ${since}` : ''}</p>
      <div className="wajib-hero-note"><Icon name="calendar" /><span>Kenaikan yang disetujui pengurus mulai dipotong <strong>{effective}</strong>.</span></div>
    </section>
  );
}
