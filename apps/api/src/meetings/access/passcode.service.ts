import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MeetingPasscode, Prisma, TenantClient } from '@repo/database';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { MeetingAccessEvents } from '../../audit/meeting-access-events.js';
import { AppException } from '../../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../../config/env.js';

/** sha256 a raw passcode (the stored hash; the raw is shown once, never persisted). */
export function hashPasscode(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** The access-plane caller context (resolved by the controller from the @OrgScoped actor). */
export interface AccessActor {
  readonly organizationId: string;
  readonly accountId: string;
  /** Non-null = a HOST own-scoped to their own meetings; null = Owner/Admin org-wide. */
  readonly hostScopeAccountId: string | null;
}

/**
 * Feature 028 (T07) — the per-meeting PASSCODE service (US1). Set/rotate/revoke run
 * on the request-scoped TenantPrismaService (admin plane — @RequirePermission(
 * 'meeting:update'); a foreign org/meeting is NOT_FOUND by construction). `matches`
 * is the DB-authoritative sha256 gate consumed by JoinLinksService.verify(): when a
 * link carries a passcodeHash the supplied passcode MUST sha256-match it (FR-002 —
 * the token pcr claim is a HINT only). At most one ACTIVE passcode per meeting
 * (MeetingPasscode.meetingId @unique); rotation supersedes (the prior hash is gone);
 * revoke clears the gate. The raw passcode is NEVER stored or audited.
 */
@Injectable()
export class PasscodeService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Set (or rotate) the meeting's passcode. The single-row upsert keeps the
   * "at most one active" invariant: a first call CREATES; a subsequent call ROTATES
   * (new hash, rotatedAt set, revokedAt cleared). Returns the row + the action taken.
   */
  async setOrRotate(
    tenant: TenantClient,
    actor: AccessActor,
    meetingId: string,
    rawPasscode: string,
    correlationId: string,
  ): Promise<{ passcode: MeetingPasscode; rotated: boolean }> {
    await this.requireMeeting(tenant, actor, meetingId);
    if (rawPasscode.length < this.env.meetingPasscodeMinLen) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'PASSCODE_TOO_SHORT',
        `The passcode must be at least ${this.env.meetingPasscodeMinLen} characters`,
      );
    }
    const passcodeHash = hashPasscode(rawPasscode);
    const existing = await tenant.meetingPasscode.findUnique({
      where: { meetingId },
    });

    if (existing === null) {
      const created = await tenant.meetingPasscode.create({
        data: {
          organizationId: actor.organizationId,
          meetingId,
          passcodeHash,
          setByAccountId: actor.accountId,
        },
      });
      await this.audit.record(
        MeetingAccessEvents.passcodeSet({
          organizationId: actor.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
          meetingId,
          passcodeId: created.id,
          correlationId,
        }),
      );
      return { passcode: created, rotated: false };
    }

    const rotated = await tenant.meetingPasscode.update({
      where: { meetingId },
      data: {
        passcodeHash,
        setByAccountId: actor.accountId,
        rotatedAt: new Date(),
        revokedAt: null,
      },
    });
    await this.audit.record(
      MeetingAccessEvents.passcodeRotated({
        organizationId: actor.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        meetingId,
        passcodeId: rotated.id,
        correlationId,
      }),
    );
    return { passcode: rotated, rotated: true };
  }

  /** Revoke the meeting's passcode — removes the gate. 404 when none active. */
  async revoke(
    tenant: TenantClient,
    actor: AccessActor,
    meetingId: string,
    correlationId: string,
  ): Promise<MeetingPasscode> {
    await this.requireMeeting(tenant, actor, meetingId);
    const existing = await tenant.meetingPasscode.findUnique({
      where: { meetingId },
    });
    if (existing === null || existing.revokedAt !== null) {
      throw notFoundPasscode();
    }
    const revoked = await tenant.meetingPasscode.update({
      where: { meetingId },
      data: { revokedAt: new Date() },
    });
    await this.audit.record(
      MeetingAccessEvents.passcodeRevoked({
        organizationId: actor.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        meetingId,
        passcodeId: revoked.id,
        correlationId,
      }),
    );
    return revoked;
  }

  /** Read the meeting's active passcode hash (null = no gate). Used by the issue() path. */
  async activeHashFor(
    tenant: TenantClient,
    meetingId: string,
  ): Promise<string | null> {
    const row = await tenant.meetingPasscode.findUnique({ where: { meetingId } });
    if (row === null || row.revokedAt !== null) return null;
    return row.passcodeHash;
  }

  /**
   * The DB-authoritative passcode gate (FR-002): a link with a passcodeHash requires
   * the supplied passcode to sha256-match. A null hash = no gate. The supplied value
   * being undefined/empty on a gated link is a refusal. Pure (no audit — the caller
   * records the typed refusal so the JoinLink target id is in scope).
   */
  matches(passcodeHash: string | null, supplied: string | undefined): boolean {
    if (passcodeHash === null) return true; // no gate (backward-compatible)
    if (supplied === undefined || supplied.length === 0) return false;
    return hashPasscode(supplied) === passcodeHash;
  }

  private async requireMeeting(
    tenant: TenantClient,
    actor: AccessActor,
    meetingId: string,
  ): Promise<void> {
    const where: Prisma.MeetingWhereInput =
      actor.hostScopeAccountId !== null
        ? { id: meetingId, hostAccountId: actor.hostScopeAccountId }
        : { id: meetingId };
    const meeting = await tenant.meeting.findFirst({ where });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
  }
}

function notFoundPasscode(): AppException {
  return new AppException(
    HttpStatus.NOT_FOUND,
    'MEETING_PASSCODE_NOT_FOUND',
    'No active passcode for this meeting',
  );
}
