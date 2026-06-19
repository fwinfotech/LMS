/**
 * Entitlement value objects + the in-process decision object (035, Art. II/III). Pure — no infra.
 *
 * The guard makes the platform's "is this account entitled to this resource?" decision explicit,
 * observable and switchable before billing (029) supplies the real resolver.
 */

/** A course's minimal paid/free marking (Clarifications). Default `free`; a `free` resource is never
 * constrained by the guard in either fallback mode. */
export type AccessRequirement = 'free' | 'paid';

/** The configured behavior used ONLY when no real entitlement provider is present. */
export type FallbackPolicy = 'allow' | 'deny';

/** Who answered the decision: a real resolver (`provider`) or the interim guard (`fallback`). */
export type EntitlementSource = 'provider' | 'fallback';

/** The machine-readable refusal reason. Set only when `allowed === false`. */
export type EntitlementReason = 'entitlement_unavailable';

/** The in-process result of the single decision point. Never persisted. */
export interface EntitlementDecision {
  /** Whether access is granted. */
  readonly allowed: boolean;
  /** `provider` when a real resolver answered; `fallback` when the interim policy answered. */
  readonly source: EntitlementSource;
  /** Present only on a deny-mode refusal (drives the distinct error code). */
  readonly reason?: EntitlementReason;
}

/**
 * Coerce a stored/unknown access-requirement value into a safe {@link AccessRequirement}. Anything that
 * is not exactly `'free'` is treated as `'paid'` (fail-closed) so a typo or future value can never
 * silently downgrade a paid resource to free (FR-002, data-model invariant).
 */
export const toAccessRequirement = (value: unknown): AccessRequirement =>
  value === 'free' ? 'free' : 'paid';

/** Build a grant decision (no reason). */
export const allowDecision = (source: EntitlementSource): EntitlementDecision => ({
  allowed: true,
  source,
});

/** Build a refusal decision; the reason is always present so the refusal carries a stable code. */
export const denyDecision = (source: EntitlementSource): EntitlementDecision => ({
  allowed: false,
  source,
  reason: 'entitlement_unavailable',
});
