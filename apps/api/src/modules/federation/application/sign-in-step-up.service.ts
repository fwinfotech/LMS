import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AuthService } from '../../auth/application/auth.service';
import type { TokenPair } from '../../auth/application/dto';
import { TOKEN_SERVICE } from '../../auth/auth.tokens';
import type { TokenService } from '../../auth/domain/ports';
import { InvalidMfaChallengeError, MfaEnrollmentRequiredError } from '../domain/errors';
import { MfaService } from './mfa.service';
import { SignInPolicyService } from './sign-in-policy.service';

/** How the first factor was proven, recorded on the challenge for audit + the verify response. */
export type SignInVia = 'password' | 'federation';

/**
 * The decision after the FIRST factor passes (040 FR-009/012): either a full session may be issued now, or
 * a second factor is required first. When required, the caller withholds the session and returns the
 * challenge to the client.
 */
export type StepUpDecision = { kind: 'session' } | { kind: 'challenge'; challengeToken: string };

/** The "second factor required" response a sign-in endpoint returns instead of a token pair. */
export interface MfaChallengeResponse {
  mfaRequired: true;
  challengeToken: string;
}

/**
 * MFA step-up coordinator (040 FR-009/012). After the first factor authenticates on EITHER the password
 * path (AuthService.login) or the federation path (FederationService.resolveSignIn), this decides whether a
 * second factor must be proven before a session is granted:
 *
 * - The member has a CONFIRMED active factor → withhold the session, mint a short-lived single-purpose
 *   `mfa_pending` challenge token (bound to the account + a fresh nonce) and require step-up.
 * - The org REQUIRES MFA and the enrollment grace has elapsed and the member has NO factor → fail CLOSED
 *   with {@link MfaEnrollmentRequiredError} (no session, no limited token; they must enroll out-of-band).
 * - Otherwise (no factor, MFA not enforced / within grace) → a full session is issued as today.
 *
 * The actual session issuance is DELEGATED to the 008 AuthService so refresh-rotation + reuse-detection stay
 * uniform with every other path. A wrong/expired challenge or code fails closed.
 */
@Injectable()
export class SignInStepUpService {
  constructor(
    private readonly mfa: MfaService,
    private readonly policy: SignInPolicyService,
    private readonly auth: AuthService,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Decide whether the just-first-factor-authenticated member may receive a full session, must step up with
   * a second factor, or must enroll one first. Throws {@link MfaEnrollmentRequiredError} for the no-factor
   * past-grace case.
   */
  async decide(tenantId: string, accountId: string, via: SignInVia): Promise<StepUpDecision> {
    const mfaActive = await this.mfa.isActive(tenantId, accountId);
    if (mfaActive) {
      // The member has a confirmed factor → a second factor is required before any session (FR-009).
      return { kind: 'challenge', challengeToken: this.mintChallenge(tenantId, accountId, via) };
    }
    // No active factor: consult the org policy. Past the enrollment grace with MFA required → fail closed.
    const policy = await this.policy.resolve(tenantId);
    if (policy.mfaRequiredEnforcedNow(this.clock.now())) {
      throw new MfaEnrollmentRequiredError();
    }
    return { kind: 'session' };
  }

  /**
   * Complete an MFA step-up: validate the challenge token, verify the presented TOTP or recovery code, and
   * ONLY THEN issue the full session via the 008 AuthService. A wrong/expired challenge or code fails closed.
   */
  async verify(
    challengeToken: string,
    code: string,
    device: string | null,
    ip: string | null,
  ): Promise<TokenPair> {
    let payload;
    try {
      payload = this.tokens.verifyMfaChallenge(challengeToken);
    } catch {
      throw new InvalidMfaChallengeError();
    }
    const ok = await this.mfa.verifyAtSignIn(payload.tenantId, payload.accountId, code);
    if (!ok) throw new InvalidMfaChallengeError();
    return this.auth.issueSessionForAccount(
      payload.tenantId,
      payload.accountId,
      device,
      ip,
      `mfa_step_up:${payload.via}`,
    );
  }

  private mintChallenge(tenantId: string, accountId: string, via: SignInVia): string {
    return this.tokens.signMfaChallenge({
      scope: 'mfa_pending',
      accountId,
      tenantId,
      nonce: this.ids.uuid(),
      via,
    });
  }
}
