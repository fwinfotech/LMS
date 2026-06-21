import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import type { OrgRole } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import {
  AuthService,
  EMAIL_CHANGE_TTL_MS,
} from '../auth/auth.service.js';
import { PasswordService } from '../auth/password.service.js';
import { SessionService } from '../auth/session.service.js';
import { AppException } from '../common/app.exception.js';
import { toPublicAccount } from '../common/dto/views.dto.js';
import type { RequestActor } from '../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';
import type {
  ExportResponseDto,
  MeResponseDto,
  SessionListResponseDto,
  TermsResponseDto,
} from './dto/accounts.dto.js';

/**
 * T027/T090/T103 — account self-service (`/me`): the FR-017 carve-out every
 * role including Auditor may use (FR-014). Covers profile correction, the
 * verified email-change flow, sessions (FR-005), terms (FR-041), export and
 * erasure (FR-042) — never exposing credentials/secrets (FR-043).
 */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditRecorder,
    private readonly auth: AuthService,
  ) {}

  me(actor: RequestActor): MeResponseDto {
    return {
      account: toPublicAccount(actor.account),
      membership:
        actor.membership === null
          ? null
          : {
              organizationId: actor.membership.organizationId,
              organizationName: actor.membership.organization.name,
              role: actor.membership.role as OrgRole,
              status: 'ACTIVE',
            },
    };
  }

  async updateProfile(
    actor: RequestActor,
    displayName: string,
  ): Promise<MeResponseDto['account']> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const account = await tx.account.update({
        where: { id: actor.accountId },
        data: { displayName },
      });
      await this.audit.record(
        IdentityEvents.accountProfileCorrected({
          accountId: actor.accountId,
          oldDisplayName: actor.account.displayName,
          newDisplayName: displayName,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return account;
    });
    return toPublicAccount(updated);
  }

  // --- password change (FR-004/FR-005) ----------------------------------------

  async changePassword(
    actor: RequestActor,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const valid = await this.passwords.verify(
      currentPassword,
      actor.account.passwordHash,
    );
    if (!valid) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'Current password is incorrect',
      );
    }
    await this.passwords.assertCompliant(newPassword);
    const passwordHash = await this.passwords.hash(newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: actor.accountId },
        data: { passwordHash, passwordUpdatedAt: new Date() },
      });
      // All OTHER sessions end (FR-004/FR-005).
      await this.sessions.revokeAllForAccount(
        actor.accountId,
        'password_change',
        actor.correlationId,
        { exceptSessionId: actor.sessionId },
        tx,
      );
      await this.audit.record(
        IdentityEvents.passwordChanged({
          accountId: actor.accountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });

    void this.email.sendSecurityNotice(actor.account.email, {
      notice: 'password_changed',
    });
  }

  // --- email change (spec edge case) -------------------------------------------

  async requestEmailChange(
    actor: RequestActor,
    newEmail: string,
    currentPassword: string,
  ): Promise<void> {
    const valid = await this.passwords.verify(
      currentPassword,
      actor.account.passwordHash,
    );
    if (!valid) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'Current password is incorrect',
      );
    }
    const email = newEmail.toLowerCase();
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

    const rawToken = await this.auth.issueVerificationToken(
      actor.accountId,
      'EMAIL_CHANGE',
      EMAIL_CHANGE_TTL_MS,
      { newEmail: email },
    );
    await this.audit.record(
      IdentityEvents.accountEmailChangeRequested({
        accountId: actor.accountId,
        newEmail: email,
        correlationId: actor.correlationId,
      }),
    );
    // Verification goes to the NEW address.
    void this.email.sendVerification(email, { token: rawToken });
  }

  async confirmEmailChange(
    actor: RequestActor,
    rawToken: string,
  ): Promise<MeResponseDto['account']> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const { accountId, newEmail } = await this.auth.consumeVerificationToken(
        rawToken,
        'EMAIL_CHANGE',
        tx,
      );
      if (accountId !== actor.accountId || newEmail === null) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'INVALID_TOKEN',
          'Token is invalid',
        );
      }
      const clash = await tx.account.findUnique({ where: { email: newEmail } });
      if (clash !== null) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'EMAIL_ALREADY_REGISTERED',
          'An account with this email already exists',
        );
      }
      const oldEmail = actor.account.email;
      const account = await tx.account.update({
        where: { id: accountId },
        // The new address is verified by this very confirmation.
        data: { email: newEmail, emailVerifiedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.accountEmailChanged({
          accountId,
          oldEmail,
          newEmail,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      // Pending invitations remain bound to the address they were sent to.
      return account;
    });
    return toPublicAccount(updated);
  }

  // --- sessions (FR-005) ----------------------------------------------------------

  async listSessions(actor: RequestActor): Promise<SessionListResponseDto> {
    const now = new Date();
    const sessions = await this.prisma.session.findMany({
      where: { accountId: actor.accountId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: sessions
        .filter((s) => this.sessions.isActive(s, now))
        .map((s) => ({
          id: s.id,
          userAgent: s.userAgent,
          createdAt: s.createdAt.toISOString(),
          lastUsedAt: s.lastUsedAt.toISOString(),
          current: s.id === actor.sessionId,
        })),
    };
  }

  async revokeSession(actor: RequestActor, sessionId: string): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
    });
    // Foreign sessions are indistinguishable from nonexistent (contract).
    if (
      session === null ||
      session.accountId !== actor.accountId ||
      session.revokedAt !== null
    ) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'SESSION_NOT_FOUND',
        'Session not found',
      );
    }
    await this.sessions.revokeSession(
      sessionId,
      actor.accountId,
      'user_revoked',
      actor.correlationId,
    );
  }

  async revokeOtherSessions(actor: RequestActor): Promise<void> {
    await this.sessions.revokeAllForAccount(
      actor.accountId,
      'user_revoked',
      actor.correlationId,
      { exceptSessionId: actor.sessionId },
    );
  }

  // --- terms (FR-041, Article VIII) --------------------------------------------------

  async terms(actor: RequestActor): Promise<TermsResponseDto> {
    const accepted = await this.prisma.termsAcceptance.findMany({
      where: { accountId: actor.accountId },
      orderBy: { acceptedAt: 'desc' },
    });
    return {
      currentVersion: this.env.termsCurrentVersion,
      accepted: accepted.map((row) => ({
        termsVersion: row.termsVersion,
        acceptedAt: row.acceptedAt.toISOString(),
      })),
    };
  }

  async acceptTerms(actor: RequestActor, termsVersion: string): Promise<void> {
    if (termsVersion !== this.env.termsCurrentVersion) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'termsVersion does not match the current platform terms',
        { details: { currentVersion: this.env.termsCurrentVersion } },
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Append-only — a fresh row per acceptance, never an update.
      await tx.termsAcceptance.create({
        data: { accountId: actor.accountId, termsVersion },
      });
      await this.audit.record(
        IdentityEvents.termsAccepted({
          accountId: actor.accountId,
          termsVersion,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- export & erasure (FR-042/FR-043) --------------------------------------------

  async export(actor: RequestActor): Promise<ExportResponseDto> {
    const [memberships, invitations, terms, sessions] = await Promise.all([
      this.prisma.membership.findMany({
        where: { accountId: actor.accountId },
        include: { organization: { select: { id: true, name: true } } },
      }),
      this.prisma.invitation.findMany({
        where: {
          OR: [
            { invitedByAccountId: actor.accountId },
            { acceptedByAccountId: actor.accountId },
            { email: actor.account.email },
          ],
        },
      }),
      this.prisma.termsAcceptance.findMany({
        where: { accountId: actor.accountId },
      }),
      this.prisma.session.findMany({
        where: { accountId: actor.accountId },
      }),
    ]);

    await this.audit.record(
      IdentityEvents.accountExported({
        accountId: actor.accountId,
        correlationId: actor.correlationId,
      }),
    );

    // Zero credentials/secrets/token material anywhere (FR-043).
    return {
      profile: {
        id: actor.account.id,
        email: actor.account.email,
        displayName: actor.account.displayName,
        emailVerified: actor.account.emailVerifiedAt !== null,
        mfaEnabled: actor.account.mfaState === 'ENABLED',
        createdAt: actor.account.createdAt.toISOString(),
      },
      membership:
        memberships.length === 0
          ? null
          : {
              items: memberships.map((m) => ({
                organizationId: m.organizationId,
                organizationName: m.organization.name,
                role: m.role,
                status: m.status,
                createdAt: m.createdAt.toISOString(),
                revokedAt: m.revokedAt?.toISOString() ?? null,
              })),
            },
      invitations: invitations.map((i) => ({
        organizationId: i.organizationId,
        email: i.email,
        role: i.role,
        status: i.status,
        createdAt: i.createdAt.toISOString(),
        expiresAt: i.expiresAt.toISOString(),
        involvement:
          i.invitedByAccountId === actor.accountId ? 'inviter' : 'invitee',
      })),
      termsAcceptances: terms.map((t) => ({
        termsVersion: t.termsVersion,
        acceptedAt: t.acceptedAt.toISOString(),
      })),
      sessions: sessions.map((s) => ({
        userAgent: s.userAgent,
        createdAt: s.createdAt.toISOString(),
        lastUsedAt: s.lastUsedAt.toISOString(),
        revoked: s.revokedAt !== null,
      })),
    };
  }

  async erase(actor: RequestActor, password: string): Promise<void> {
    const valid = await this.passwords.verify(
      password,
      actor.account.passwordHash,
    );
    if (!valid) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'Password is incorrect',
      );
    }

    await this.anonymizeAccount(actor.accountId, actor.correlationId);
  }

  /**
   * The pseudonymization core (FR-042 / C7), extracted so BOTH self-service
   * `erase()` and feature 020's org-mediated erasure orchestrator share ONE
   * implementation. Pseudonymizes the account (email/displayName/password/MFA),
   * revokes sessions + recovery codes, and KEEPS the append-only audit
   * (`account.erased`) — never deletes audit/consent rows. Throws LAST_OWNER (409)
   * when the subject is the sole active OWNER (transfer ownership first).
   */
  async anonymizeAccount(
    accountId: string,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { accountId, status: 'ACTIVE' },
      });

      if (membership !== null && membership.role === 'OWNER') {
        const otherOwners = await tx.membership.count({
          where: {
            organizationId: membership.organizationId,
            role: 'OWNER',
            status: 'ACTIVE',
            id: { not: membership.id },
          },
        });
        if (otherOwners === 0) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'LAST_OWNER',
            'Transfer ownership or close the organization before erasure (FR-009)',
          );
        }
      }

      // Record while the membership is still ACTIVE so the event lands in
      // the org-scoped history (data-model.md org-stamping rule).
      await this.audit.record(
        IdentityEvents.accountErased({
          accountId,
          correlationId,
        }),
        tx,
      );

      if (membership !== null) {
        await tx.membership.update({
          where: { id: membership.id },
          data: { status: 'REVOKED', revokedAt: new Date() },
        });
        await this.audit.record(
          IdentityEvents.membershipLeft({
            accountId,
            organizationId: membership.organizationId,
            membershipId: membership.id,
            roleHeld: membership.role,
            correlationId,
          }),
          tx,
        );
      }

      // Anonymize: the row id remains as the pseudonymous reference (C7).
      await tx.account.update({
        where: { id: accountId },
        data: {
          email: `erased+${accountId}@erased.invalid`,
          displayName: 'Erased user',
          passwordHash: this.passwords.erasedSentinel(),
          mfaState: 'DISABLED',
          mfaSecretEnc: null,
          mfaEnabledAt: null,
          erasedAt: new Date(),
        },
      });
      await tx.mfaRecoveryCode.deleteMany({
        where: { accountId },
      });
      await tx.verificationToken.updateMany({
        where: { accountId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await this.sessions.revokeAllForAccount(
        accountId,
        'account_erased',
        correlationId,
        {},
        tx,
      );
    });
  }
}
