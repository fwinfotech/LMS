import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Account, PrismaClient } from '@repo/database';
import type { PrismaLike } from '../audit/audit-events.repository.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { EMAIL_PORT, type EmailPort } from '../email/email.port.js';

/**
 * T022 — sign-in lockout (FR-003): 5 consecutive failures (password OR MFA
 * step — research assumption 4) lock the account for 15 minutes. Attempts
 * during the lock get 429 ACCOUNT_LOCKED + Retry-After; success resets the
 * counter; the lockout is audited and the holder notified via the EmailPort.
 */
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES = 15;

@Injectable()
export class LockoutService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  /** Throws 429 ACCOUNT_LOCKED (+ Retry-After) while the lock window is open. */
  assertNotLocked(account: Pick<Account, 'lockedUntil'>): void {
    if (account.lockedUntil !== null && account.lockedUntil > new Date()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((account.lockedUntil.getTime() - Date.now()) / 1000),
      );
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'ACCOUNT_LOCKED',
        'Too many failed sign-in attempts — try again later',
        { retryAfterSeconds },
      );
    }
  }

  /**
   * Records one failed attempt (password or MFA). On the 5th consecutive
   * failure the account locks for 15 minutes (counter resets so the next
   * window starts fresh after the lock expires). Returns the lock expiry
   * when this failure triggered the lockout, else null — callers turn a
   * just-triggered lock into 429 ACCOUNT_LOCKED.
   */
  async registerFailure(
    account: Pick<Account, 'id' | 'email' | 'failedSignInCount'>,
    correlationId: string,
    tx?: PrismaLike,
  ): Promise<Date | null> {
    const client = tx ?? this.prisma;
    const failedCount = account.failedSignInCount + 1;

    await this.audit.record(
      IdentityEvents.signinFailed({
        accountId: account.id,
        failedCount,
        correlationId,
      }),
      tx,
    );

    if (failedCount >= LOCKOUT_THRESHOLD) {
      const lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
      await client.account.update({
        where: { id: account.id },
        data: { failedSignInCount: 0, lockedUntil },
      });
      await this.audit.record(
        IdentityEvents.lockedOut({
          accountId: account.id,
          lockedUntil,
          correlationId,
        }),
        tx,
      );
      // Fire-and-forget notification — delivery never blocks the record.
      void this.email.sendLockoutNotice(account.email, {
        lockedUntil: lockedUntil.toISOString(),
      });
      return lockedUntil;
    }

    await client.account.update({
      where: { id: account.id },
      data: { failedSignInCount: failedCount },
    });
    return null;
  }

  /** 429 for the attempt that just triggered the lock (FR-003). */
  throwLocked(lockedUntil: Date): never {
    throw new AppException(
      HttpStatus.TOO_MANY_REQUESTS,
      'ACCOUNT_LOCKED',
      'Too many failed sign-in attempts — try again later',
      {
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((lockedUntil.getTime() - Date.now()) / 1000),
        ),
      },
    );
  }

  /** A successful sign-in resets the counter (FR-003). */
  async registerSuccess(accountId: string, tx?: PrismaLike): Promise<void> {
    const client = tx ?? this.prisma;
    await client.account.update({
      where: { id: accountId },
      data: { failedSignInCount: 0, lockedUntil: null },
    });
  }
}
