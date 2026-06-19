import { DomainError } from '@repo/shared-kernel';

/**
 * Raised when a `paid`-marked resource is refused because no real entitlement provider is present and
 * the fallback policy is `deny` (035, FR-004). It is a `forbidden` kind (→ 403) but carries the stable
 * code `ENTITLEMENT_UNAVAILABLE`, distinct from not-enrolled (`404 NOT_FOUND`) and not-authorized
 * (`403 FORBIDDEN`) so learners get an honest "purchasing isn't available yet" signal rather than a
 * grant that is later revoked (SC-005).
 *
 * It extends `DomainError` directly (rather than `ForbiddenError`) only so the literal `code` can be
 * overridden cleanly; the HTTP mapping is identical to any other `forbidden` error.
 */
export class EntitlementUnavailableError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'ENTITLEMENT_UNAVAILABLE' as const;

  constructor() {
    super("This course isn't available to purchase yet.");
  }
}
