import { describeRow } from '@koperasi/domain/kosipa';
import type { MemberPayrollRow as AppPayrollRow } from '@koperasi/application/kosipa/payroll';
import type { PayrollRow } from '../../../server/kosipa/member.reader.ts';
import { monthLong, titleCase } from '../../../lib/utils/dates.ts';

// Payroll deductions ("Potongan") as RECORDED in trans_potongan_matrix, broken down by the domain catalog (describeRow). The
// recorded total is shown as is; when it differs from the sum of its components the screen says so instead of correcting it.

export type DeductionComponent = { key: string; label: string; group: string; amount4: number };
export type DeductionPeriod = {
  id: number; reference: string | null; period: string; periodKey: string | null;
  status: { label: string; tone: 'success' | 'waiting' | 'muted' };
  total4: number; components: DeductionComponent[]; componentSum4: number; totalMatches: boolean;
};

const STATUS = { APPROVED: { label: 'Disetujui', tone: 'success' }, OPEN: { label: 'Dalam proses', tone: 'waiting' }, UNKNOWN: { label: 'Status tidak tercatat', tone: 'muted' } } as const;

export function buildDeductionPeriods(history: readonly AppPayrollRow[], rows: readonly PayrollRow[]): DeductionPeriod[] {
  const amounts = new Map(rows.map((r) => [r.id, r.amounts]));
  return history.map((h) => {
    const breakdown = describeRow(amounts.get(h.id) ?? { total_potongan: '0' });
    const period = h.header.state === 'OK' ? h.header.period : null;
    const parts = /^(\d{4})-(0?[1-9]|1[0-2])$/.exec(period?.trim() ?? '');
    const key = parts && parts[1] !== '0000' ? `${parts[1]}-${parts[2].padStart(2, '0')}` : null;
    const status = h.header.state === 'OK' ? STATUS[h.header.status] : STATUS.UNKNOWN;
    return {
      id: h.id, reference: h.docNo.trim() || null, period: monthLong(key), periodKey: key, status, total4: h.total4,
      components: breakdown.components.map((c) => ({ key: c.column, label: titleCase(c.label), group: c.group, amount4: c.amount4 })).sort((a, b) => b.amount4 - a.amount4),
      componentSum4: breakdown.componentSum4, totalMatches: breakdown.sumMatchesTotal,
    };
  });
}
