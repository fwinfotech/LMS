import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { SignInPolicyService } from '../application/sign-in-policy.service';
import {
  SignInStepUpService,
  type SignInVia,
  type StepUpDecision,
} from '../application/sign-in-step-up.service';

/**
 * The org sign-in policy + MFA step-up gate the 008 password-login path consults at the authentication
 * boundary (040 FR-009/011/012). Registered into `AuthService` at startup so auth never imports federation
 * (no cycle).
 *
 * - `enforcePasswordLogin` evaluates the policy with `via: 'password'`, throwing `SsoRequiredError` (→ 403)
 *   when the org requires SSO and the grace window has elapsed — directing the member to their provider.
 * - `stepUp` runs the second-factor decision: a member with an active factor gets a `challenge`; an org
 *   that requires MFA past the grace window with no factor fails closed (`MfaEnrollmentRequiredError`);
 *   otherwise the password path issues a full session as before.
 *
 * The SSO-required grace anchor is `now` (default grace 0 → effective immediately at the next sign-in).
 */
@Injectable()
export class SignInGateAdapter {
  constructor(
    private readonly policy: SignInPolicyService,
    private readonly stepUpService: SignInStepUpService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async enforcePasswordLogin(tenantId: string, accountId: string): Promise<void> {
    await this.policy.evaluate(tenantId, accountId, {
      graceStartedAt: this.clock.now(),
      mfaActive: false,
      via: 'password',
    });
  }

  stepUp(tenantId: string, accountId: string, via: SignInVia): Promise<StepUpDecision> {
    return this.stepUpService.decide(tenantId, accountId, via);
  }
}
