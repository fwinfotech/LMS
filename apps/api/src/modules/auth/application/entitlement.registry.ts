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
  // 041: ADDITIONAL resolvers OR'd in (allow-if-any). The primary `resolver` (039) decides paid vs free
  // and is the authoritative source; an additional resolver may GRANT access a learner obtained another
  // way (a seat assignment, a live trial). It can only ever ADD an allow — a `false` from an additional
  // resolver never overrides the primary's allow. This keeps the decision single + consistent (FR-014).
  private readonly additional: EntitlementResolver[] = [];

  register(resolver: EntitlementResolver): void {
    this.resolver = resolver;
  }

  /**
   * Register an ADDITIONAL allow-if-any resolver (041). Additive and backward-compatible: with no
   * additional resolvers, `isAllowed` behaves exactly as before (the primary resolver's answer).
   */
  registerAdditional(resolver: EntitlementResolver): void {
    this.additional.push(resolver);
  }

  /**
   * Whether a real resolver has been registered (035). Lets the entitlement guard tell "no provider yet
   * → apply the fallback policy" apart from "029's resolver answered". Driven by the PRIMARY resolver
   * (039) only — an additional resolver never flips the system into "has provider"; the guard still
   * defers to the primary's free-vs-paid decision. Additive; default-allow behavior unchanged.
   */
  hasProvider(): boolean {
    return this.resolver !== null;
  }

  async isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean> {
    if (!this.resolver) return true; // no primary provider yet → default-allow (035)
    if (await this.resolver(tenantId, accountId, resource)) return true;
    // The primary refused (e.g. no paid entitlement); a seat/trial may still grant access (allow-if-any).
    for (const extra of this.additional) {
      if (await extra(tenantId, accountId, resource)) return true;
    }
    return false;
  }
}
