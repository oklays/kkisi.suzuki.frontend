import Link from 'next/link';
import { Icon } from '@/components/ui/Icon';
import { ServiceArt } from '@/components/ui/ServiceArt';
import { SheetTrigger } from '@/components/overlay/Sheet';
import { Skeleton, StatusBadge, UnavailableState } from '@/components/feedback/States';
import { PrivacyToggle, Sensitive } from '@/providers/PrivacyProvider';
import { compact4, compactSen, rupiah4, rupiahSen } from '@/lib/utils/money';
import { monthShort } from '@/lib/utils/dates';
import { HOME_GRID } from '@/features/ppob/services/ppob';
import { getActiveDeductions, getSavingsSummary } from '@/features/savings/services/savings.server';
import { getActiveLoan, getLoanApplications } from '@/features/loans/services/loans.server';
import { getDeductionPeriods } from '@/features/deductions/services/deductions.server';
import { getShuYears } from '@/features/shu/services/shu.server';
import { getPpobCredit, getStoreCredit } from '@/features/store-credit/services/store-credit.server';
import { getProfile } from '@/features/member/services/member.server';
import { INSTALLMENT_LABEL } from '@/features/loans/services/loans';

// ------------------------------------------------------------------------------------------------------------ limit card
// Remaining store credit (POS rule), this month's Simpanan Wajib deduction, remaining PPOB limit and the latest published SHU.
export async function LimitCard() {
  const [store, ppob, deductions, shu, profile] = await Promise.all([getStoreCredit(), getPpobCredit(), getActiveDeductions(), getShuYears(), getProfile()]);
  const credit = store.state === 'ok' ? store.data.credit : null;
  const amount = store.state !== 'ok' ? null : credit?.eligible ? rupiahSen(credit.remainingSen) : 'Tidak tersedia';
  const leftPercent = credit?.eligible && credit.limitSen > 0 ? Math.round((credit.remainingSen / credit.limitSen) * 100) : null;
  const wajib = deductions.state === 'ok' ? deductions.data.find((d) => d.type.toUpperCase() === 'SIMPANAN WAJIB') : undefined;
  const shuYear = shu.state === 'ok' ? shu.data[0] : undefined;
  const items = [
    { label: 'Potongan Wajib', value: deductions.state !== 'ok' ? '—' : wajib ? compactSen(wajib.monthlySen) : 'Rp0', note: 'per bulan' },
    { label: 'Limit PPOB', value: ppob.state !== 'ok' ? '—' : ppob.data.credit.eligible ? compactSen(ppob.data.credit.remainingSen) : 'Tidak tersedia', note: 'sisa bulan ini' },
    { label: 'SHU', value: shu.state !== 'ok' ? '—' : shuYear ? compactSen(shuYear.incomeSen) : 'Belum ada', note: shuYear ? `Tahun ${shuYear.year}` : 'belum dibagikan' },
  ];
  return (
    <section className="balance limit-card" aria-label="Limit kredit toko, potongan wajib, limit PPOB, dan SHU">
      <div className="balance-top">
        <div>
          <div className="balance-label">Limit Kredit Toko<PrivacyToggle what="saldo" /></div>
          <div className={`amount${amount && credit?.eligible ? '' : ' is-unavailable'}`}>{amount ? <Sensitive>{amount}</Sensitive> : 'Belum dapat dimuat'}</div>
          {credit?.eligible && leftPercent !== null ? (
            <div className="limit-meter">
              <div className="bar" role="img" aria-label={`Sisa ${leftPercent} persen dari plafon`}><b style={{ ['--limit-left' as string]: `${leftPercent}%` }} /></div>
              <small>Sisa dari plafon <strong><Sensitive>{rupiahSen(credit.limitSen)}</Sensitive></strong></small>
            </div>
          ) : null}
        </div>
        <Link className="qr" href="/lainnya?buka=qr" aria-label="Lihat QR ID anggota"><Icon name="qr" /></Link>
      </div>
      <div className="balance-breakdown">
        {items.map((t) => <div key={t.label}><small>{t.label}</small><strong><Sensitive>{t.value}</Sensitive></strong><em>{t.note}</em></div>)}
      </div>
      <div className="balance-footer">
        <span>NIK {profile.nik}</span>
        <Link href="/saldo">Lihat rincian <Icon name="chevronRight" /></Link>
      </div>
    </section>
  );
}
export function LimitCardSkeleton() {
  return (
    <section className="balance limit-card" aria-label="Memuat limit kredit toko" aria-busy="true">
      <Skeleton onBlue height={14} width={110} /><Skeleton onBlue height={34} width={190} style={{ marginTop: 10 }} />
      <div className="balance-breakdown">{[0, 1, 2].map((i) => <div key={i}><Skeleton onBlue height={28} /></div>)}</div>
      <div className="balance-footer"><Skeleton onBlue height={12} width={90} /></div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------------------ services
function ServiceLink({ label, href, art, tone }: (typeof HOME_GRID)[number]) {
  return <Link className={`service ${tone}`} href={href}><span className="service-art"><ServiceArt name={art} /></span><span>{label}</span></Link>;
}
export function ServicesGrid() {
  const all = (
    <>
      <h3 className="sheet-section">Isi ulang</h3>
      <div className="services">{HOME_GRID.filter((s) => ['Token', 'Pulsa', 'Paket Data'].includes(s.label)).map((s) => <ServiceLink key={s.href} {...s} />)}</div>
      <h3 className="sheet-section">Bayar tagihan</h3>
      <div className="services">{HOME_GRID.filter((s) => ['Pascabayar', 'Air PDAM', 'Internet'].includes(s.label)).map((s) => <ServiceLink key={s.href} {...s} />)}</div>
      <h3 className="sheet-section">Belanja anggota</h3>
      <div className="services"><ServiceLink {...HOME_GRID[4]} /></div>
      <h3 className="sheet-section">Layanan koperasi</h3>
      <div className="coop-grid">
        {COOP_LINKS.map((c) => <Link key={c.href} className="coop-item" href={c.href}><Icon name={c.icon} /><strong>{c.label}</strong></Link>)}
      </div>
    </>
  );
  return (
    <section aria-labelledby="services-title">
      <div className="section-heading"><div><h2 id="services-title">Isi ulang dan bayar</h2><p>Kebutuhan harian, tinggal pilih.</p></div></div>
      <div className="services">
        {HOME_GRID.map((s) => <ServiceLink key={s.href} {...s} />)}
        <SheetTrigger className="service more" title="Semua layanan" subtitle="Mau isi ulang, bayar, atau belanja?" content={all}>
          <span className="service-art"><ServiceArt name="more" /></span><span>Lainnya</span>
        </SheetTrigger>
      </div>
    </section>
  );
}

const COOP_LINKS = [
  { href: '/simpanan', label: 'Simpanan', icon: 'wallet' as const },
  { href: '/pinjaman', label: 'Pinjaman', icon: 'loan' as const },
  { href: '/potongan', label: 'Potongan', icon: 'receipt' as const },
  { href: '/shu', label: 'SHU', icon: 'pie' as const },
];

// ------------------------------------------------------------------------------------------------------------ cooperative grid
export async function CoopGrid() {
  const [savings, loan, deductions, shu] = await Promise.all([getSavingsSummary(), getActiveLoan(), getDeductionPeriods(), getShuYears()]);
  const hints = {
    '/simpanan': savings.state === 'ok' ? compact4(savings.data.totalRecorded4) : '—',
    '/pinjaman': loan.state !== 'ok' ? '—' : loan.data ? loan.data.monthsLeftLabel : 'Tidak ada',
    '/potongan': deductions.state !== 'ok' ? '—' : deductions.data[0] ? `${monthShort(deductions.data[0].periodKey).split(' ')[0]}: ${compact4(deductions.data[0].total4)}` : 'Belum ada',
    '/shu': shu.state !== 'ok' ? '—' : shu.data[0] ? `Tahun ${shu.data[0].year}` : 'Belum ada',
  } as Record<string, string>;
  return (
    <div className="coop-grid">
      {COOP_LINKS.map((c) => (
        <Link key={c.href} className="coop-item" href={c.href}><Icon name={c.icon} /><strong>{c.label}</strong><small><Sensitive>{hints[c.href]}</Sensitive></small></Link>
      ))}
    </div>
  );
}
export function CoopGridSkeleton() {
  return <div className="coop-grid" aria-busy="true">{COOP_LINKS.map((c) => <div key={c.href} className="coop-item"><Icon name={c.icon} /><strong>{c.label}</strong><Skeleton height={10} width={46} /></div>)}</div>;
}

// ------------------------------------------------------------------------------------------------------------ reminders
export async function Reminders() {
  const [loan, apps] = await Promise.all([getActiveLoan(), getLoanApplications()]);
  if (loan.state !== 'ok' && apps.state !== 'ok') return <UnavailableState what="Pengingat" />;
  const items: React.ReactNode[] = [];
  if (loan.state === 'ok' && loan.data?.current) {
    const c = loan.data.current;
    items.push(
      <Link key="inst" className="reminder" href="/pinjaman#rincian-angsuran">
        <div className="reminder-title">Angsuran ke-{c.no ?? '?'} {loan.data.title}</div>
        <div className="reminder-bottom"><small><Sensitive>{rupiah4(c.total4)}</Sensitive> · {c.month}</small><StatusBadge tone={c.status === 'overdue' ? 'danger' : 'waiting'}>{INSTALLMENT_LABEL[c.status]}</StatusBadge></div>
      </Link>,
    );
  }
  if (apps.state === 'ok') {
    for (const a of apps.data.filter((x) => x.status.tone === 'waiting').slice(0, 2)) {
      items.push(
        <Link key={`app${a.id}`} className="reminder" href="/pinjaman?tab=pengajuan">
          <div className="reminder-title">Pengajuan {a.title}</div>
          <div className="reminder-bottom"><small><Sensitive>{rupiahSen(a.amountSen)}</Sensitive>{a.months ? ` untuk ${a.months} bulan` : ''}</small><StatusBadge tone="waiting">{a.status.label}</StatusBadge></div>
        </Link>,
      );
    }
  }
  if (items.length === 0) return <div className="reminders"><p className="reminder" style={{ fontSize: 12, color: 'var(--muted)' }}>Tidak ada angsuran atau pengajuan yang menunggu.</p></div>;
  return <div className="reminders">{items}</div>;
}
export function RemindersSkeleton() {
  return <div className="reminders" aria-busy="true">{[0, 1].map((i) => <div key={i} className="reminder"><Skeleton height={14} width="70%" /><Skeleton height={12} width="45%" style={{ marginTop: 9 }} /></div>)}</div>;
}
