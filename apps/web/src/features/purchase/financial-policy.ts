import { PURCHASE_BASELINE_POLICY_V1, type PurchaseFixturePolicy } from '@koperasi/domain/purchase';

export type PurchaseFinancialPolicyName = 'baseline-v1';

/**
 * D-03: tax, discounts, charges and fractional totals are calculated only under an explicitly configured policy.
 * Without PURCHASE_FINANCIAL_POLICY=baseline-v1 the writer keeps the narrow whole-Rupiah, untaxed, undiscounted subset.
 */
export function purchaseFinancialPolicyName(env: Record<string, string | undefined> = process.env): PurchaseFinancialPolicyName | null {
  return env.PURCHASE_FINANCIAL_POLICY === 'baseline-v1' ? 'baseline-v1' : null;
}

export function purchaseFinancialPolicy(name: PurchaseFinancialPolicyName | null = purchaseFinancialPolicyName()): PurchaseFixturePolicy | undefined {
  return name === 'baseline-v1' ? PURCHASE_BASELINE_POLICY_V1 : undefined;
}
