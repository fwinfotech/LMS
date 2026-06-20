import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { SsoRequiredError } from '../domain/errors';
import type { SignInPolicyReaderPort } from '../domain/ports';
import { SignInPolicy } from '../domain/sign-in-policy';
import { SIGN_IN_POLICY_READER } from '../federation.tokens';

export interface SignInContext {
  /** When the org's SSO/MFA requirement became effective for this member (grace-window anchor). */
  graceStartedAt: Date;
  /** Whether the member currently has an active (confirmed) second factor. */
  mfaActive: boolean;
  /** The authentication path being attempted, so SSO-required can refuse the password path. */
  via: 'password' | 'federation';
}

export interface SignInPolicyDecision {
  /** True when MFA-required enforcement should block protected actions now (grace window elapsed). */
  mfaEnforcementBlocks: boolean;
}

/**
 * Resolves the org SignInPolicy (from the 006 POLICY_CATALOG) and enforces it at the authentication
 * boundary (040 FR-011/012): SSO-required refuses the password path (directing the member to the
 * provider) once its grace window elapses; MFA-required blocks protected actions after the enrollment
 * grace window for a member without an active second factor. Re-evaluated per request (existing sessions
 * are not hard-killed). Both the password and federated sign-in paths consult this.
 */
@Injectable()
export class SignInPolicyService {
  constructor(
    @Inject(SIGN_IN_POLICY_READER) private readonly reader: SignInPolicyReaderPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async resolve(tenantId: string): Promise<SignInPolicy> {
    return SignInPolicy.fromPolicies(await this.reader.resolve(tenantId));
  }

  /**
   * Evaluate the policy for a member. Throws {@link SsoRequiredError} when SSO-required blocks the password
   * path. Returns whether MFA-required enforcement currently blocks protected actions for this member.
   */
  async evaluate(
    tenantId: string,
    _accountId: string,
    context: SignInContext,
  ): Promise<SignInPolicyDecision> {
    const policy = await this.resolve(tenantId);
    const now = this.clock.now();

    // SSO-required refuses the platform-password path once its grace window elapses (FR-011).
    if (context.via === 'password' && policy.ssoEnforcedNow(context.graceStartedAt, now)) {
      throw new SsoRequiredError();
    }

    // MFA-required blocks protected actions for a member with no active second factor after the grace
    // window (FR-012). A member who already has MFA active is unaffected.
    const mfaEnforcementBlocks =
      !context.mfaActive && policy.mfaEnforcedNow(context.graceStartedAt, now);

    return { mfaEnforcementBlocks };
  }
}
