import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Account, PrismaClient, Session } from '@repo/database';
import type { PrismaLike } from '../audit/audit-events.repository.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T023 — sessions (FR-005, research R7): refresh tokens are 256-bit random
 * values prefixed with the session id (`<sessionId>.<random>`) so reuse of a
 * rotated token can be attributed to its session; only the SHA-256 hash is
 * stored. Rotation is an atomic compare-and-swap; presenting a superseded
 * token revokes the whole session (`reuse_detected`, audited). Idle expiry
 * 7 d (sliding lastUsedAt), absolute 30 d — env-tunable.
 */
export type SessionRevocationReason =
  | 'signout'
  | 'password_change'
  | 'membership_revoked'
  | 'reuse_detected'
  | 'expired'
  | 'user_revoked'
  | 'admin_action'
  | 'account_erased';

export interface IssuedSession {
  session: Session;
  refreshToken: string;
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  get idleMs(): number {
    return this.env.refreshIdleDays * 86_400_000;
  }

  private newRefreshToken(sessionId: string): string {
    return `${sessionId}.${randomBytes(32).toString('base64url')}`;
  }

  async createSession(
    accountId: string,
    userAgent: string | null,
    tx?: PrismaLike,
  ): Promise<IssuedSession> {
    const client = tx ?? this.prisma;
    const sessionId = crypto.randomUUID();
    const refreshToken = this.newRefreshToken(sessionId);
    const session = await client.session.create({
      data: {
        id: sessionId,
        accountId,
        refreshTokenHash: hashToken(refreshToken),
        userAgent,
        absoluteExpiresAt: new Date(
          Date.now() + this.env.refreshAbsoluteDays * 86_400_000,
        ),
      },
    });
    return { session, refreshToken };
  }

  /** True when the session is currently usable (not revoked/expired). */
  isActive(session: Session, now = new Date()): boolean {
    return (
      session.revokedAt === null &&
      session.absoluteExpiresAt > now &&
      session.lastUsedAt.getTime() + this.idleMs > now.getTime()
    );
  }

  /**
   * Rotates the refresh token. Reuse of a rotated token revokes the entire
   * session and audits `session.reuse_detected` (research R7).
   */
  async rotate(
    rawRefreshToken: string,
    correlationId: string,
  ): Promise<{ session: Session & { account: Account }; refreshToken: string }> {
    const invalid = (): AppException =>
      new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Refresh token is invalid, expired, or revoked',
      );

    const sessionId = rawRefreshToken.split('.')[0];
    if (sessionId === undefined || sessionId.length === 0) throw invalid();

    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { account: true },
    });
    if (session === null) throw invalid();

    if (!this.isActive(session)) throw invalid();

    const presentedHash = hashToken(rawRefreshToken);
    if (presentedHash !== session.refreshTokenHash) {
      // Reuse of a superseded token — revoke the whole session.
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revokedReason: 'reuse_detected' },
      });
      await this.audit.record(
        IdentityEvents.sessionReuseDetected({
          accountId: session.accountId,
          correlationId,
        }),
      );
      await this.audit.record(
        IdentityEvents.sessionRevoked({
          accountId: session.accountId,
          reason: 'reuse_detected',
          correlationId,
        }),
      );
      throw invalid();
    }

    const refreshToken = this.newRefreshToken(session.id);
    // Atomic compare-and-swap: only rotates if the hash is still current.
    const updated = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: presentedHash },
      data: {
        refreshTokenHash: hashToken(refreshToken),
        lastUsedAt: new Date(),
      },
    });
    if (updated.count === 0) throw invalid();

    return { session, refreshToken };
  }

  async revokeSession(
    sessionId: string,
    accountId: string,
    reason: SessionRevocationReason,
    correlationId: string,
    tx?: PrismaLike,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.session.updateMany({
      where: { id: sessionId, accountId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    await this.audit.record(
      IdentityEvents.sessionRevoked({ accountId, reason, correlationId }),
      tx,
    );
  }

  /** Bulk revocation (password change/reset, membership revocation, erasure). */
  async revokeAllForAccount(
    accountId: string,
    reason: SessionRevocationReason,
    correlationId: string,
    options: { exceptSessionId?: string } = {},
    tx?: PrismaLike,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const result = await client.session.updateMany({
      where: {
        accountId,
        revokedAt: null,
        ...(options.exceptSessionId !== undefined
          ? { id: { not: options.exceptSessionId } }
          : {}),
      },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    if (result.count > 0) {
      await this.audit.record(
        IdentityEvents.sessionRevoked({
          accountId,
          reason,
          count: result.count,
          correlationId,
        }),
        tx,
      );
    }
    return result.count;
  }
}
