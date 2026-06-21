import { z } from 'zod';

/**
 * Feature 015 — shared billing types + the inbound-webhook Zod schema
 * (data-model.md §8 / contracts/webhooks.md). The API consumes the schema +
 * resolution shapes; the SPA imports the types only (no `any`,
 * `verbatimModuleSyntax`-friendly).
 */

/**
 * The subscription lifecycle status — mirrors the Prisma `SubscriptionStatus`
 * enum, plus the synthetic `'NONE'` (no subscription row → safe-permissive
 * numeric default + default-deny premium gates).
 */
export type SubscriptionStatusValue =
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'CANCELLED'
  | 'LAPSED'
  | 'NONE';

/**
 * The premium/compliance feature-gate keys an org may be entitled to (FR-015).
 * A plan/add-on's `entitlements.features` lists the keys it grants; the
 * EntitlementService unions them; `isEntitled` default-denies an absent key.
 */
export const ENTITLEMENT_FEATURE_KEYS = [
  'recording',
  'attendance_certificates',
  'compliance_pack',
  'legal_hold',
  'branding',
] as const;

export type EntitlementFeatureKey = (typeof ENTITLEMENT_FEATURE_KEYS)[number];

/**
 * The numeric plan limits resolved for an org. `null` = unbounded (the
 * safe-permissive default when no plan / no limit configured). Each field feeds
 * one of the four FROZEN plan-limit ports.
 */
export interface OrgNumericLimits {
  /** → PlanLimitsPort (002). */
  maxDurationMinutes: number | null;
  /** → PlanLimitsPort (002). */
  maxConcurrentActiveMeetings: number | null;
  /** → RoomCapacityPort (003). */
  maxRoomParticipants: number | null;
  /** → MediaCapacityPort (004). */
  maxMediaParticipants: number | null;
  /** → FilePlanLimitsPort (010). */
  fileMaxSizeBytes: number | null;
  /** → FilePlanLimitsPort (010). */
  fileAllowedMimeTypes: readonly string[] | null;
  maxSeats: number | null;
}

/**
 * The in-memory resolution `EntitlementService.resolve(orgId)` returns (NOT a
 * stored row). The four seam adapters read `limits.*`; the entitlements GET
 * returns it (with `features` serialized to an array); other features call
 * `isEntitled` / `limit`.
 */
export interface OrgEntitlements {
  organizationId: string;
  status: SubscriptionStatusValue;
  /** base seats + sum(ACTIVE grant seats). */
  seatAllowance: number;
  limits: OrgNumericLimits;
  /** entitled premium/compliance gate keys (default-deny absent). */
  features: ReadonlySet<string>;
}

/**
 * The `entitlements` JSON shape stored on a Plan / AddOn catalog row. Numeric
 * limits raise the ceiling (an add-on extends the plan); features are unioned.
 * An absent/null numeric limit means "no constraint from this source".
 */
export interface PlanEntitlements {
  limits: Partial<Record<keyof OrgNumericLimits, number | readonly string[] | null>>;
  features: readonly string[];
}

/** A processor-agnostic normalized payment event kind. */
export const PAYMENT_EVENT_TYPES = [
  'PAYMENT_SUCCEEDED',
  'PAYMENT_FAILED',
  'SUBSCRIPTION_UPDATED',
  'SUBSCRIPTION_CANCELLED',
] as const;

export type PaymentEventTypeValue = (typeof PAYMENT_EVENT_TYPES)[number];

/**
 * The webhook event the API handler validates BEFORE any billing logic runs
 * (Article XVII, contracts/webhooks.md). The processor-shaped body is normalized
 * by `PaymentProcessorPort.parseWebhookEvent`; this schema validates the
 * normalized shape. `.strict()` rejects extra fields (a malformed/untrusted
 * payload → 400, nothing applied).
 */
export const webhookEventSchema = z
  .object({
    /** The processor's event id — the idempotency key (exactly-once ledger). */
    id: z.string().min(1),
    /** The normalized event type. */
    type: z.enum(PAYMENT_EVENT_TYPES),
    /** The processor's event time (epoch seconds) — the stale-event ordering guard. */
    created_at: z.number().int().nonnegative(),
    /** The event payload — the processor's subscription ref + amount/token refs. */
    payload: z
      .object({
        subscription: z
          .object({ id: z.string().min(1) })
          .strict()
          .optional(),
        /** amount in minor units (paise), optional. */
        amount: z.number().int().nonnegative().optional(),
        /** a payment-method token/ref — NEVER raw card data. */
        paymentMethodToken: z.string().min(1).optional(),
        brandHint: z.string().min(1).optional(),
        last4Hint: z.string().min(1).optional(),
      })
      .strict(),
  })
  .strict();

export type WebhookEvent = z.infer<typeof webhookEventSchema>;
