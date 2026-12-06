import { loanSchedule, type LoanMethod, type Schedule } from './loan-schedule.ts';
import { decimalSen } from './member-request.ts';

export type LoanReviewLimits = {
  minAmount: string | null; maxAmount: string | null; minMonths: number; maxMonths: number; active: boolean;
};
export type LoanReviewTerms = {
  method: string | null; rate: string | null; admin: string | null; insurance: string | null;
  maxAmount: string | null; maxMonths: number; active: boolean;
};
export type LoanReviewPolicy = {
  method: LoanMethod; rateBp: number; adminBp: number | null; insuranceBp: number | null;
  minSen: number; maxSen: number; minMonths: number; maxMonths: number; editable: boolean;
};
export type LoanReviewInput = { amount: string; months: number };
export type LoanReviewPayroll = { salary: string | null; existing: string | null };
export type LoanReviewSimulation = { ok: false; field: 'policy' | 'amount' | 'months'; message: string } | {
  ok: true; schedule: Schedule; adminSen: number | null; insuranceSen: number | null;
  payroll: { salarySen: number | null; existingSen: number | null; projectedSen: number | null; limitSen: number | null } | null;
};

function nonnegativeSen(value: string | null): number | null {
  if (value === null || !/^\d+(?:\.\d{1,2}0*)?$/.test(value)) return null;
  try { return decimalSen(value); } catch { return null; }
}

function basisPoints(value: string | null): number | null {
  const rate = nonnegativeSen(value);
  return rate !== null && rate <= 10_000 ? rate : null;
}

export function resolveLoanReviewPolicy(product: string, limits: LoanReviewLimits | null, matches: readonly LoanReviewTerms[]): LoanReviewPolicy | null {
  if (matches.length !== 1) return null;
  const [terms] = matches;
  const rateBp = basisPoints(terms.rate);
  if ((terms.method !== 'Flat' && terms.method !== 'Anuitas') || rateBp === null) return null;
  const variantMinimum = product === 'KASBON >1X POT' ? 2 : 1;
  const variantMaximum = product === 'KASBON 1X POT' ? 1 : 360;
  const minMonths = Math.max(variantMinimum, limits?.minMonths || 1);
  const maxMonths = Math.min(variantMaximum, limits?.maxMonths || 360, terms.maxMonths || 360);
  const mobileMax = nonnegativeSen(limits?.maxAmount ?? null);
  const minSen = nonnegativeSen(limits?.minAmount ?? null) ?? 0;
  const maxSen = Math.min(mobileMax || Number.MAX_SAFE_INTEGER, nonnegativeSen(terms.maxAmount) || Number.MAX_SAFE_INTEGER);
  const editable = Boolean(terms.active && limits?.active && mobileMax && minSen > 0 && minSen <= maxSen
    && Number.isInteger(minMonths) && Number.isInteger(maxMonths) && minMonths <= maxMonths && limits.minMonths > 0 && limits.maxMonths > 0);
  return { method: terms.method, rateBp, adminBp: basisPoints(terms.admin), insuranceBp: basisPoints(terms.insurance), minSen, maxSen, minMonths, maxMonths, editable };
}

function roundedRupiahPercent(principalSen: number, bp: number) {
  return Number((BigInt(principalSen) * BigInt(bp) + BigInt(500_000)) / BigInt(1_000_000) * BigInt(100));
}

export function calculateLoanReview(policy: LoanReviewPolicy | null, input: LoanReviewInput, payroll: LoanReviewPayroll | null, enforceLimits = true): LoanReviewSimulation {
  if (!policy) return { ok: false, field: 'policy', message: 'Metode atau jasa pinjaman belum terverifikasi di master.' };
  const principalSen = nonnegativeSen(input.amount);
  if (!principalSen || principalSen % 100 !== 0) return { ok: false, field: 'amount', message: 'Isi nominal positif dalam Rupiah bulat.' };
  if (policy.editable && enforceLimits && (principalSen < policy.minSen || principalSen > policy.maxSen)) {
    return { ok: false, field: 'amount', message: 'Nominal berada di luar batas produk pinjaman.' };
  }
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 360 || (policy.editable && enforceLimits && (input.months < policy.minMonths || input.months > policy.maxMonths))) {
    return { ok: false, field: 'months', message: 'Tenor berada di luar batas produk pinjaman.' };
  }
  let schedule: Schedule;
  try { schedule = loanSchedule({ method: policy.method, monthlyRateBp: policy.rateBp, months: input.months, principalSen }); }
  catch { return { ok: false, field: 'amount', message: 'Nominal dan tenor tidak dapat menghasilkan jadwal yang valid.' }; }
  if (!Number.isSafeInteger(schedule.totalSen)) return { ok: false, field: 'amount', message: 'Total pembayaran melampaui batas yang dapat dihitung.' };
  const adminSen = policy.adminBp === null ? null : roundedRupiahPercent(principalSen, policy.adminBp);
  const insuranceSen = policy.insuranceBp === null ? null : roundedRupiahPercent(principalSen, policy.insuranceBp);
  const salarySen = nonnegativeSen(payroll?.salary ?? null);
  const existingSen = nonnegativeSen(payroll?.existing ?? null);
  const projected = existingSen === null ? null : existingSen + schedule.rows[0].totalSen;
  return { ok: true, schedule, adminSen, insuranceSen, payroll: payroll ? {
    salarySen, existingSen, projectedSen: Number.isSafeInteger(projected) ? projected : null,
    limitSen: salarySen !== null && salarySen > 0 ? roundedRupiahPercent(salarySen, 7000) : null,
  } : null };
}
