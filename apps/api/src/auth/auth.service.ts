import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  Account,
  Membership,
  PrismaClient,
  VerificationPurpose,
} from '@repo/database';
import type { OrgRole } from '@repo/shared';
import type { PrismaLike } from '../audit/audit-events.repository.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { AppException } from '../common/app.exception.js';
import {
  toPublicAccount,
  type PublicAccountDto,
} from '../common/dto/views.dto.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';
import { RecoveryCodesService } from '../mfa/recovery-codes.service.js';
import { SecretCipher } from '../mfa/secret-cipher.js';
import { validateTotpCode } from '../mfa/totp.js';
import { LockoutService } from './lockout.service.js';
import { PasswordService } from './password.service.js';
import { hashToken, SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

export const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60_000;
export const PASSWORD_RESET_TTL_MS = 60 * 60_000;
export const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60_000;

export interface TokenPairResult {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  account: PublicAccountDto;
  membership: { organizationId: string; role: OrgRole } | null;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly lockout: LockoutService,
    private readonly audit: AuditRecorder,
    private readonly cipher: SecretCipher,
    private readonly recoveryCodes: RecoveryCodesService,
  ) {}

  // --- shared helpers ---------------------------------------------------------

  /**
   * Issues a single-use verification token (FR-001/FR-004), superseding
   * prior unused tokens of the same purpose (research R15). Returns the raw
   * token — it travels only in the emailed link.
   */
  async issueVerificationToken(
    accountId: string,
    purpose: VerificationPurpose,
    ttlMs: number,
    options: { newEmail?: string } = {},
    tx?: PrismaLike,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    const raw = randomBytes(32).toString('base64url');
    await client.verificationToken.updateMany({
      where: { accountId, purpose, usedAt: null },
      data: { usedAt: new Date() },
    });
    await client.verificationToken.create({
      data: {
        accountId,
        purpose,
        tokenHash: hashToken(raw),
        newEmail: options.newEmail ?? null,
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    return raw;
  }

  /** Looks up + consumes a single-use token; throws contract 400/409s. */
  async consumeVerificationToken(
    rawToken: string,
    purpose: VerificationPurpose,
    tx?: PrismaLike,
  ): Promise<{ accountId: string; newEmail: string | null }> {
    const client = tx ?? this.prisma;
    const token = await client.verificationToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
    });
    if (token === null || token.purpose !== purpose) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_TOKEN',
        'Token is invalid',
      );
    }
    if (token.usedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'TOKEN_ALREADY_USED',
        'Token has already been used',
      );
    }
    if (token.expiresAt <= new Date()) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'TOKEN_EXPIRED',
        'Token has expired',
      );
    }
    await client.verificationToken.update({
      where: { id: token.id },
      data: { usedAt: new Date() },
    });
    return { accountId: token.accountId, newEmail: token.newEmail };
  }

  private async buildTokenPair(
    account: Account,
    membership: Membership | null,
    refreshToken: string,
    sessionId: string,
  ): Promise<TokenPairResult> {
    const accessToken = await this.tokens.signAccessToken({
      sub: account.id,
      sid: sessionId,
    });
    return {
      accessToken,
      accessTokenExpiresIn: this.tokens.accessTokenTtlSeconds,
      refreshToken,
      account: toPublicAccount(account),
      membership:
        membership === null
          ? null
          : {
              organizationId: membership.organizationId,
              role: membership.role as OrgRole,
            },
    };
  }

  private invalidCredentials(): AppException {
    return new AppException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
      'Email or password is incorrect',
    );
  }

  // --- signup & verification (FR-001, FR-041) ---------------------------------

  async signup(
    input: {
      email: string;
      displayName: string;
      password: string;
      termsVersion: string;
    },
    correlationId: string,
  ): Promise<PublicAccountDto> {
    const email = input.email.toLowerCase();
    if (input.termsVersion !== this.env.termsCurrentVersion) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'termsVersion does not match the current platform terms',
        { details: { currentVersion: this.env.termsCurrentVersion } },
      );
    }
    await this.passwords.assertCompliant(input.password);

    const existing = await this.prisma.account.findUnique({
      where: { email },
    });
    if (existing !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'EMAIL_ALREADY_REGISTERED',
        'An account with this email already exists',
      );
    }

    const passwordHash = await this.passwords.hash(input.password);

    const { account, rawToken } = await this.prisma.$transaction(
      async (tx) => {
        const created = await tx.account.create({
          data: { email, displayName: input.displayName, passwordHash },
        });
        await tx.termsAcceptance.create({
          data: { accountId: created.id, termsVersion: input.termsVersion },
        });
        const raw = await this.issueVerificationToken(
          created.id,
          'EMAIL_VERIFY',
          VERIFY_EMAIL_TTL_MS,
          {},
          tx,
        );
        await this.audit.record(
          IdentityEvents.accountCreated({
            accountId: created.id,
            email,
            correlationId,
          }),
          tx,
        );
        await this.audit.record(
          IdentityEvents.termsAccepted({
            accountId: created.id,
            termsVersion: input.termsVersion,
            correlationId,
          }),
          tx,
        );
        return { account: created, rawToken: raw };
      },
    );

    void this.email.sendVerification(email, { token: rawToken });
    return toPublicAccount(account);
  }

  async verifyEmail(
    rawToken: string,
    correlationId: string,
  ): Promise<{ verified: boolean }> {
    await this.prisma.$transaction(async (tx) => {
      const { accountId } = await this.consumeVerificationToken(
        rawToken,
        'EMAIL_VERIFY',
        tx,
      );
      await tx.account.update({
        where: { id: accountId },
        data: { emailVerifiedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.accountEmailVerified({ accountId, correlationId }),
        tx,
      );
    });
    return { verified: true };
  }

  /** 202 always — never reveals whether the email exists. */
  async resendVerification(email: string): Promise<void> {
    const account = await this.prisma.account.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (account === null || account.emailVerifiedAt !== null) return;
    const rawToken = await this.issueVerificationToken(
      account.id,
      'EMAIL_VERIFY',
      VERIFY_EMAIL_TTL_MS,
    );
    void this.email.sendVerification(account.email, { token: rawToken });
  }

  // --- sign-in (FR-003, FR-029) -------------------------------------------------

  async signin(
    input: { email: string; password: string },
    userAgent: string | null,
    correlationId: string,
  ): Promise<
    | ({ status: 'ok' } & TokenPairResult)
    | { status: 'mfa_required'; mfaToken: string }
  > {
    const account = await this.prisma.account.findUnique({
      where: { email: input.email.toLowerCase() },
      include: {
        memberships: { where: { status: 'ACTIVE' } },
      },
    });
    if (account === null || account.erasedAt !== null) {
      throw this.invalidCredentials();
    }

    this.lockout.assertNotLocked(account);

    const valid = await this.passwords.verify(
      input.password,
      account.passwordHash,
    );
    if (!valid) {
      const lockedUntil = await this.lockout.registerFailure(
        account,
        correlationId,
      );
      if (lockedUntil !== null) this.lockout.throwLocked(lockedUntil);
      throw this.invalidCredentials();
    }

    if (account.mfaState === 'ENABLED') {
      // Password verified, but NO session until the second factor (FR-029).
      const mfaToken = await this.tokens.signMfaChallengeToken(account.id);
      return { status: 'mfa_required', mfaToken };
    }

    await this.lockout.registerSuccess(account.id);
    const { session, refreshToken } = await this.sessions.createSession(
      account.id,
      userAgent,
    );
    await this.audit.record(
      IdentityEvents.signinSucceeded({ accountId: account.id, correlationId }),
    );
    const pair = await this.buildTokenPair(
      account,
      account.memberships[0] ?? null,
      refreshToken,
      session.id,
    );
    return { status: 'ok', ...pair };
  }

  // --- MFA challenge (T074 — FR-029/FR-030) --------------------------------------

  async mfaChallenge(
    input: { mfaToken: string; code?: string; recoveryCode?: string },
    userAgent: string | null,
    correlationId: string,
  ): Promise<{ status: 'ok' } & TokenPairResult> {
    const payload = await this.tokens.verifyMfaChallengeToken(input.mfaToken);
    if (payload === null) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Challenge token is invalid or expired — restart sign-in',
      );
    }

    const account = await this.prisma.account.findUnique({
      where: { id: payload.sub },
      include: { memberships: { where: { status: 'ACTIVE' } } },
    });
    if (
      account === null ||
      account.erasedAt !== null ||
      account.mfaState !== 'ENABLED' ||
      account.mfaSecretEnc === null
    ) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Challenge token is invalid or expired — restart sign-in',
      );
    }

    this.lockout.assertNotLocked(account);

    let usedRecoveryCode = false;
    let valid = false;
    if (input.code !== undefined) {
      valid = validateTotpCode(
        this.cipher.decrypt(account.mfaSecretEnc),
        input.code,
      );
    } else if (input.recoveryCode !== undefined) {
      valid = await this.recoveryCodes.consume(
        account.id,
        input.recoveryCode,
      );
      usedRecoveryCode = valid;
    }

    if (!valid) {
      await this.audit.record(
        IdentityEvents.mfaChallengeFailed({
          accountId: account.id,
          correlationId,
        }),
      );
      const lockedUntil = await this.lockout.registerFailure(
        account,
        correlationId,
      );
      if (lockedUntil !== null) this.lockout.throwLocked(lockedUntil);
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_MFA_CODE',
        'The code is invalid, expired, or already used',
      );
    }

    if (usedRecoveryCode) {
      await this.audit.record(
        IdentityEvents.mfaRecoveryCodeUsed({
          accountId: account.id,
          correlationId,
        }),
      );
    }
    await this.audit.record(
      IdentityEvents.mfaChallengeSucceeded({
        accountId: account.id,
        correlationId,
      }),
    );

    await this.lockout.registerSuccess(account.id);
    const { session, refreshToken } = await this.sessions.createSession(
      account.id,
      userAgent,
    );
    await this.audit.record(
      IdentityEvents.signinSucceeded({ accountId: account.id, correlationId }),
    );
    const pair = await this.buildTokenPair(
      account,
      account.memberships[0] ?? null,
      refreshToken,
      session.id,
    );
    return { status: 'ok', ...pair };
  }

  // --- refresh & signout (research R7) ---------------------------------------------

  async refresh(
    rawRefreshToken: string,
    correlationId: string,
  ): Promise<TokenPairResult> {
    const { session, refreshToken } = await this.sessions.rotate(
      rawRefreshToken,
      correlationId,
    );
    const membership = await this.prisma.membership.findFirst({
      where: { accountId: session.accountId, status: 'ACTIVE' },
    });
    return this.buildTokenPair(
      session.account,
      membership,
      refreshToken,
      session.id,
    );
  }

  async signout(
    accountId: string,
    sessionId: string,
    correlationId: string,
  ): Promise<void> {
    await this.sessions.revokeSession(
      sessionId,
      accountId,
      'signout',
      correlationId,
    );
    await this.audit.record(
      IdentityEvents.signedOut({ accountId, correlationId }),
    );
  }

  // --- password forgot/reset (T089 — FR-004) -----------------------------------------

  /** 202 always — no enumeration. */
  async forgotPassword(email: string, correlationId: string): Promise<void> {
    const account = await this.prisma.account.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (account === null || account.erasedAt !== null) return;
    const rawToken = await this.issueVerificationToken(
      account.id,
      'PASSWORD_RESET',
      PASSWORD_RESET_TTL_MS,
    );
    await this.audit.record(
      IdentityEvents.passwordResetRequested({
        accountId: account.id,
        correlationId,
      }),
    );
    void this.email.sendPasswordReset(account.email, { token: rawToken });
  }

  async resetPassword(
    rawToken: string,
    newPassword: string,
    correlationId: string,
  ): Promise<{ reset: boolean }> {
    await this.passwords.assertCompliant(newPassword);
    const passwordHash = await this.passwords.hash(newPassword);

    const accountId = await this.prisma.$transaction(async (tx) => {
      const { accountId: id } = await this.consumeVerificationToken(
        rawToken,
        'PASSWORD_RESET',
        tx,
      );
      await tx.account.update({
        where: { id },
        data: {
          passwordHash,
          passwordUpdatedAt: new Date(),
          failedSignInCount: 0,
          lockedUntil: null,
        },
      });
      // ALL sessions end; MFA untouched (FR-004).
      await this.sessions.revokeAllForAccount(
        id,
        'password_change',
        correlationId,
        {},
        tx,
      );
      await this.audit.record(
        IdentityEvents.passwordResetCompleted({
          accountId: id,
          correlationId,
        }),
        tx,
      );
      return id;
    });

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
    });
    if (account !== null) {
      void this.email.sendSecurityNotice(account.email, {
        notice: 'password_reset_completed',
      });
    }
    return { reset: true };
  }
}
