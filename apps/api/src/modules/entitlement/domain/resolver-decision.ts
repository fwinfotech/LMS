/**
 * The in-process result of the paid-entitlement resolver (039). Never persisted. `reason` is present
 * only on a refusal so a consumer can surface the distinct `ENTITLEMENT_REQUIRED` code.
 */
export type EntitlementReason = 'entitlement_required';

export interface EntitlementDecision {
  readonly allowed: boolean;
  readonly reason?: EntitlementReason;
}

export const allow = (): EntitlementDecision => ({ allowed: true });
export const refuse = (): EntitlementDecision => ({
  allowed: false,
  reason: 'entitlement_required',
});
