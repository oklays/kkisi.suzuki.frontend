import type { Metadata } from 'next';
import { Screen } from '@/components/layout/Screen';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState, UnavailableState } from '@/components/feedback/States';
import { DeductionChangeForm } from '@/features/deductions/components/DeductionChangeForm';
import { WajibDeductionHero } from '@/features/deductions/components/WajibDeductionHero';
import { isWajibDeduction } from '@/features/deductions/services/wajib-link';
import { getActiveDeductions } from '@/features/savings/services/savings.server';
import { getProfile } from '@/features/member/services/member.server';
import { businessMonth, monthLong } from '@/lib/utils/dates';
import { featureFlags } from '@/server/container';

export const metadata: Metadata = { title: 'Simpanan Wajib' };

/**
 * Share link for raising Simpanan Wajib (sent to members over WhatsApp): https://<origin>/simpanan-wajib.
 * The member first sees the Simpanan Wajib deduction active today, then the request form for that type only.
 * Approval stays in KOSIPA (legacy pengajuan mobile screen); this page only records an OPEN request through the signed intake.
 */
export default async function SimpananWajibPage() {
  const [profile, deductions] = await Promise.all([getProfile(), getActiveDeductions()]);
  const effective = monthLong(businessMonth(new Date(), 1).key);
  const flags = featureFlags();
  const wajib = deductions.state === 'ok' ? deductions.data.find((d) => isWajibDeduction(d.type)) : undefined;
  return (
    <Screen name="simpanan-wajib" footerSpace={74} className="formpage">
      <PageHeader title="Simpanan Wajib" subtitle="Kenaikan potongan" back="/beranda" symbol="document" />
      <main id="main" className="content">
        {deductions.state !== 'ok' ? <UnavailableState what="Potongan Simpanan Wajib" compact={false} />
          : !wajib ? <EmptyState icon="receipt" title="Belum ada potongan Simpanan Wajib">Potongan Simpanan Wajib Anda belum tercatat aktif. Hubungi pengurus koperasi.</EmptyState>
            : <>
              <WajibDeductionHero name={profile.name} section={profile.section} monthlySen={wajib.monthlySen} since={wajib.since} effective={effective} />
              <DeductionChangeForm section={profile.section ?? '-'} effective={effective} options={[{ type: wajib.type, label: wajib.label, monthlySen: wajib.monthlySen }]} enabled={flags.enableDeductionChange}
                intro={{ step: 'AJUKAN KENAIKAN', title: 'Naikkan Simpanan Wajib', text: 'Isi potongan baru yang lebih besar dari potongan saat ini.' }} />
            </>}
      </main>
    </Screen>
  );
}
