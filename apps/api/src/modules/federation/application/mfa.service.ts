import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import {
  InvalidMfaCodeError,
  LastFactorError,
  MfaAlreadyEnrolledError,
  MfaNotActiveError,
  MfaNotPendingError,
} from '../domain/errors';
import type {
  FederationRepository,
  MfaRepository,
  RecoveryCodeHasherPort,
  SecretBoxPort,
  TotpPort,
} from '../domain/ports';
import { RecoveryCodeSet } from '../domain/recovery-code-set';
import {
  FEDERATION_REPOSITORY,
  MFA_REPOSITORY,
  RECOVERY_CODE_HASHER,
  SECRET_BOX_PORT,
  TOTP_PORT,
} from '../federation.tokens';

const RECOVERY_SET_SIZE = 10;
const ISSUER = 'Lumen';

/**
 * Second-factor (TOTP) use cases (040, completes 008 FR-004/005). Enroll mints a pending, unconfirmed
 * enrollment with a sealed seed; confirm verifies a current code, activates it, and issues a single set of
 * recovery codes (shown once); challenge accepts a current code OR an unused recovery code (single-use);
 * remove/regenerate honour the last-factor guard. TOTP seeds and recovery codes are NEVER returned after
 * their single display or logged (FR-017). Session issuance for `challenge` is delegated by the caller.
 */
@Injectable()
export class MfaService {
  constructor(
    @Inject(MFA_REPOSITORY) private readonly mfa: MfaRepository,
    @Inject(FEDERATION_REPOSITORY) private readonly federation: FederationRepository,
    @Inject(TOTP_PORT) private readonly totp: TotpPort,
    @Inject(SECRET_BOX_PORT) private readonly secretBox: SecretBoxPort,
    @Inject(RECOVERY_CODE_HASHER) private readonly hasher: RecoveryCodeHasherPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Begin enrollment: a pending (unconfirmed) seed + the otpauth URI/QR for the authenticator app. */
  async enroll(
    actor: Principal,
    accountLabel: string,
  ): Promise<{ otpauthUri: string; qrSvg: string }> {
    const existing = await this.mfa.findEnrollment(actor.tenantId, actor.accountId);
    if (existing && existing.confirmedAt !== null) throw new MfaAlreadyEnrolledError();
    const now = this.clock.now();
    const secret = this.totp.generateSecret();
    if (!existing) {
      const created = await this.mfa.createPending({
        id: this.ids.uuid(),
        tenantId: actor.tenantId,
        accountId: actor.accountId,
        secretCiphertext: this.secretBox.seal(secret),
        createdAt: now,
      });
      // A concurrent confirmed enrollment slipped in between find and create.
      if (!created) throw new MfaAlreadyEnrolledError();
    } else {
      // A prior unconfirmed enrollment is replaced with a fresh pending seed (idempotent re-enroll).
      await this.mfa.removeEnrollment(actor.tenantId, actor.accountId, {
        name: 'MfaEnrollmentReset',
        tenantId: actor.tenantId,
        payload: { accountId: actor.accountId },
        occurredAt: now,
      });
      await this.mfa.createPending({
        id: this.ids.uuid(),
        tenantId: actor.tenantId,
        accountId: actor.accountId,
        secretCiphertext: this.secretBox.seal(secret),
        createdAt: now,
      });
    }
    const otpauthUri = this.totp.otpauthUri(secret, accountLabel, ISSUER);
    const qrSvg = await this.totp.qrSvg(otpauthUri);
    return { otpauthUri, qrSvg };
  }

  /** Confirm enrollment with a current code → activate + issue the one-time recovery code set. */
  async confirm(actor: Principal, code: string): Promise<{ recoveryCodes: string[] }> {
    const enrollment = await this.mfa.findEnrollment(actor.tenantId, actor.accountId);
    if (!enrollment || enrollment.confirmedAt !== null) throw new MfaNotPendingError();
    const secret = this.secretBox.open(enrollment.secretCiphertext);
    const now = this.clock.now();
    if (!this.totp.verify(secret, code, now)) throw new InvalidMfaCodeError();
    await this.mfa.confirm(actor.tenantId, actor.accountId, now, {
      name: 'MfaEnrolled',
      tenantId: actor.tenantId,
      payload: { accountId: actor.accountId },
      occurredAt: now,
    });
    return this.issueRecoveryCodes(actor, now);
  }

  /**
   * Verify a second factor (current TOTP code OR an unused recovery code) for a member with MFA active.
   * Recovery codes are single-use: a claimed code can never succeed again (SC-004). Returns true on success.
   */
  async verifyAtSignIn(tenantId: string, accountId: string, code: string): Promise<boolean> {
    const enrollment = await this.mfa.findEnrollment(tenantId, accountId);
    if (!enrollment || enrollment.confirmedAt === null) return false;
    const now = this.clock.now();
    const secret = this.secretBox.open(enrollment.secretCiphertext);
    if (this.totp.verify(secret, code, now)) return true;
    // Fall back to a recovery code, claimed single-use.
    const claimed = await this.mfa.claimRecoveryCode(
      tenantId,
      accountId,
      this.hasher.hash(code),
      now,
      {
        name: 'RecoveryCodeUsed',
        tenantId,
        payload: { accountId },
        occurredAt: now,
      },
    );
    return claimed;
  }

  /** Challenge for the authenticated member's own account (used by the explicit challenge route). */
  async challenge(actor: Principal, code: string): Promise<void> {
    const ok = await this.verifyAtSignIn(actor.tenantId, actor.accountId, code);
    if (!ok) throw new InvalidMfaCodeError();
  }

  /** Whether the member has an ACTIVE (confirmed) second factor — feeds the last-factor guard + read model. */
  async isActive(tenantId: string, accountId: string): Promise<boolean> {
    const enrollment = await this.mfa.findEnrollment(tenantId, accountId);
    return enrollment !== null && enrollment.confirmedAt !== null;
  }

  /** Remaining unused recovery codes in the current generation (count only — never the codes). */
  async remainingRecoveryCodes(actor: Principal): Promise<number> {
    return this.mfa.remainingRecoveryCodes(actor.tenantId, actor.accountId);
  }

  /** Regenerate the full set, invalidating all prior codes (FR-010). Requires an active second factor. */
  async regenerateRecoveryCodes(actor: Principal): Promise<{ recoveryCodes: string[] }> {
    if (!(await this.isActive(actor.tenantId, actor.accountId))) throw new MfaNotActiveError();
    return this.issueRecoveryCodes(actor, this.clock.now());
  }

  /** Remove the second factor (FR-010), honouring the last-factor guard when MFA is the only method. */
  async remove(actor: Principal, hasPassword: boolean): Promise<void> {
    if (!(await this.isActive(actor.tenantId, actor.accountId))) throw new MfaNotActiveError();
    const links = await this.federation.listLinks(actor.tenantId, actor.accountId);
    // LAST-FACTOR GUARD: removing MFA must leave at least one other sign-in method (FR-007, SC-008).
    if (!hasPassword && links.length === 0) throw new LastFactorError();
    const now = this.clock.now();
    await this.mfa.removeEnrollment(actor.tenantId, actor.accountId, {
      name: 'MfaRemoved',
      tenantId: actor.tenantId,
      payload: { accountId: actor.accountId },
      occurredAt: now,
    });
  }

  private async issueRecoveryCodes(
    actor: Principal,
    now: Date,
  ): Promise<{ recoveryCodes: string[] }> {
    const set = RecoveryCodeSet.generate(this.ids.uuid(), RECOVERY_SET_SIZE);
    // Persist only KEYED hashes (the hasher applies the same normalization + HMAC used at challenge time).
    await this.mfa.replaceRecoveryCodes({
      tenantId: actor.tenantId,
      accountId: actor.accountId,
      generationId: set.generationId,
      hashes: set.raw().map((c) => this.hasher.hash(c)),
      event: {
        name: 'RecoveryCodesRegenerated',
        tenantId: actor.tenantId,
        payload: { accountId: actor.accountId },
        occurredAt: now,
      },
    });
    return { recoveryCodes: [...set.raw()] };
  }
}
