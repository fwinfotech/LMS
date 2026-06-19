import type { AccessRequirement } from './entitlement-decision';

/**
 * Tenant-scoped read of the 011 course access-requirement marking (035 → 011). A course not visible in
 * this tenant resolves fail-closed as `'paid'` (it is "not found for this tenant", never granted).
 */
export interface CourseAccessRequirementPort {
  accessRequirement(tenantId: string, courseId: string): Promise<AccessRequirement>;
}

/**
 * Whether a real entitlement resolver has been registered (029 fills it via the 008 EntitlementRegistry).
 * When present, the guard defers entirely to it and the fallback never runs (FR-006).
 */
export interface ProviderProbe {
  hasProvider(): boolean;
  isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean>;
}

/**
 * The alarmable observability signal emitted ONLY when the fallback grants a `paid` resource (FR-005).
 * Carries ids + the classification only — no secrets, no unredacted PII.
 */
export interface FallbackGrantSignalPort {
  emitGrant(input: {
    tenantId: string;
    accountId: string;
    courseId: string;
    accessRequirement: 'paid';
  }): void;
}

/**
 * In-process counter incremented exactly once per emitted fallback-grant signal. Makes "exactly one
 * signal per grant" assertable (SC-003) and powers an operator alarm on any non-zero production rate.
 */
export interface FallbackGrantCounter {
  increment(): void;
  count(): number;
}
