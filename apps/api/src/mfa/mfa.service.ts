import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { RecoveryCodesService } from './recovery-codes.service.js';
import { SecretCipher } from './secret-cipher.js';
import {
  buildOtpauthUri,
  generateTotpSecret,
  validateTotpCode,
} from './totp.js';

/**
 * T072/T073 — MFA enrollment (FR-027..FR-031, research R4). Two-step:
 * provision (secret + otpauth URI shown once, state PENDING) → confirm with
 * a valid code (state ENABLED, 10 recovery codes shown once). Voluntary
 * enrollment behaves identically for every role (FR-031).
 */
@Injectable()
export class MfaService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly cipher: SecretCipher,
    private readonly recoveryCodes: RecoveryCodesService,
    private readonly audit: AuditRecorder,
  ) {}

  async startEnrollment(
    actor: RequestActor,
  ): Promise<{ secret: string; otpauthUri: string }> {
    if (actor.account.mfaState === 'ENABLED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_ALREADY_ENROLLED',
        'MFA is already enabled — reset it before re-enrolling',
      );
    }

    const secret = generateTotpSecret();
    await this.prisma.account.update({
      where: { id: actor.accountId },
      data: { mfaState: 'PENDING', mfaSecretEnc: this.cipher.encrypt(secret) },
    });
    await this.audit.record(
      IdentityEvents.mfaEnrollmentStarted({
        accountId: actor.accountId,
        correlationId: actor.correlationId,
      }),
    );
    return {
      secret,
      otpauthUri: buildOtpauthUri(secret, actor.account.email),
    };
  }

  async confirmEnrollment(
    actor: RequestActor,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    if (account.mfaState !== 'PENDING' || account.mfaSecretEnc === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_NOT_ENROLLED',
        'No pending MFA enrollment — start enrollment first',
      );
    }

    const secret = this.cipher.decrypt(account.mfaSecretEnc);
    if (!validateTotpCode(secret, code)) {
      // Enrollment stays PENDING on a wrong code.
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_MFA_CODE',
        'The code is invalid — check your authenticator app',
      );
    }

    const rawCodes = await this.prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: account.id },
        data: { mfaState: 'ENABLED', mfaEnabledAt: new Date() },
      });
      const codes = await this.recoveryCodes.issue(account.id, tx);
      await this.audit.record(
        IdentityEvents.mfaEnrolled({
          accountId: account.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return codes;
    });

    return { recoveryCodes: rawCodes };
  }

  async regenerateRecoveryCodes(
    actor: RequestActor,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    if (account.mfaState !== 'ENABLED' || account.mfaSecretEnc === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_NOT_ENROLLED',
        'MFA is not enabled on this account',
      );
    }
    if (!validateTotpCode(this.cipher.decrypt(account.mfaSecretEnc), code)) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_MFA_CODE',
        'The code is invalid — re-authentication required (FR-030)',
      );
    }

    const rawCodes = await this.prisma.$transaction(async (tx) => {
      const codes = await this.recoveryCodes.issue(account.id, tx);
      await this.audit.record(
        IdentityEvents.mfaRecoveryCodesRegenerated({
          accountId: account.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return codes;
    });
    return { recoveryCodes: rawCodes };
  }

  /** Voluntary disable — only for roles where MFA is optional (FR-031). */
  async disable(actor: RequestActor, code: string): Promise<void> {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    if (account.mfaState !== 'ENABLED' || account.mfaSecretEnc === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_NOT_ENROLLED',
        'MFA is not enabled on this account',
      );
    }
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MFA_REQUIRED_FOR_ROLE',
        'Owners and Admins must keep MFA enabled (FR-028)',
      );
    }
    if (!validateTotpCode(this.cipher.decrypt(account.mfaSecretEnc), code)) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_MFA_CODE',
        'The code is invalid',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: account.id },
        data: { mfaState: 'DISABLED', mfaSecretEnc: null, mfaEnabledAt: null },
      });
      await this.recoveryCodes.purge(account.id, tx);
      await this.audit.record(
        IdentityEvents.mfaReset({
          actorAccountId: account.id,
          targetAccountId: account.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }
}
