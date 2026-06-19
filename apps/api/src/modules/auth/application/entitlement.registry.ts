import { Injectable } from '@nestjs/common';

/** Resolves whether an account may access a paid resource. Supplied by billing (029) at module init. */
export type EntitlementResolver = (
  tenantId: string,
  accountId: string,
  resource: string,
) => Promise<boolean>;

/**
 * Indirection so billing can supply the real paid-access check without auth/enrollments depending on
 * billing (which would invert the layering). Until a resolver is registered the system is default-allow
 * (free product), exactly as 008/015 specified; once billing registers, the paywall is live.
 */
@Injectable()
export class EntitlementRegistry {
  private resolver: EntitlementResolver | null = null;

  register(resolver: EntitlementResolver): void {
    this.resolver = resolver;
  }

  /**
   * Whether a real resolver has been registered (035). Lets the entitlement guard tell "no provider yet
   * → apply the fallback policy" apart from "029's resolver answered". Additive; the default-allow
   * behavior of `isAllowed` is unchanged.
   */
  hasProvider(): boolean {
    return this.resolver !== null;
  }

  async isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean> {
    return this.resolver ? this.resolver(tenantId, accountId, resource) : true;
  }
}
