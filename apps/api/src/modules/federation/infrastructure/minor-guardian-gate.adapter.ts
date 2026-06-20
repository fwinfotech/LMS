import { Injectable } from '@nestjs/common';

import { GuardianConsentResolver } from '../../minor-guardian/application/guardian-consent.resolver';
import type { MinorGatePort } from '../application/federation.service';

/**
 * Bridges federated/social sign-in to the 036 guardian-consent gate (040 minor protection, fail-closed).
 * A minor may federate-sign-in only when their organization's guardian-consent state is satisfied. We
 * consult the {@link GuardianConsentResolver} with the `third_party_sharing` purpose — federated sign-in
 * shares provider-asserted attributes (a third-party data flow, Article VI) — and allow ONLY when the
 * decision is `not_a_minor` (adult) or `allowed` (minor with valid guardian consent). Any other decision
 * (`guardian_consent_missing`, `banned`, unknown age) denies — fail-closed, so an unconsented minor's JIT
 * account yields no usable session.
 */
const FEDERATION_PURPOSE = 'third_party_sharing';

@Injectable()
export class MinorGuardianGateAdapter implements MinorGatePort {
  constructor(private readonly resolver: GuardianConsentResolver) {}

  async isFederatedSignInAllowed(tenantId: string, accountId: string): Promise<boolean> {
    const decision = await this.resolver.resolve(tenantId, accountId, FEDERATION_PURPOSE);
    return decision === 'not_a_minor' || decision === 'allowed';
  }
}
