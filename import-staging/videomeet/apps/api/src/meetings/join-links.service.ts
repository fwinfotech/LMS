import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { JoinLink, Meeting, MeetingOccurrence, PrismaClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TokenService } from '../auth/token.service.js';

export interface PrismaTx {
  joinLink: PrismaClient['joinLink'];
}

/**
 * Feature 028 — the outcome of enforcing a link's single-identity binding against a
 * redeeming identity (US2). UNBOUND = a legacy link with no gate; CONSUMED = this
 * identity just claimed the binding (first redeemer); ALREADY = this identity already
 * holds it (idempotent); VIOLATION = a DIFFERENT identity already claimed it (refuse).
 */
export type BindingOutcome =
  | { kind: 'UNBOUND' }
  | { kind: 'CONSUMED' }
  | { kind: 'ALREADY' }
  | { kind: 'VIOLATION' };

export interface IssuedJoinLink {
  link: JoinLink;
  /** Raw shareable URL — returned ONCE, to the issuer; never stored/logged. */
  url: string;
}

/** Result of resolving a join token against the authoritative DB row. */
export interface VerifiedJoinLink {
  link: JoinLink;
  meeting: Meeting;
  occurrence: MeetingOccurrence | null;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * T049 — join-link minting + DB-authoritative verification (R3/R7).
 *
 * A link is a jose JWT (purpose meeting_host/meeting_participant) PLUS a
 * `JoinLink` row storing only the SHA-256 `tokenHash` (never the raw token —
 * mirrors 001 Invitation.tokenHash). The DB row is re-checked on EVERY use
 * (scope + window + revocation), so cancellation is immediate (FR-023).
 */
@Injectable()
export class JoinLinksService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
  ) {}

  /** Window: [scheduledStart − openMin, scheduledEnd + graceMin] (R7). */
  computeWindow(startsAt: Date, durationMinutes: number): {
    validFrom: Date;
    validUntil: Date;
  } {
    const validFrom = new Date(
      startsAt.getTime() - this.env.joinWindowOpenMin * 60_000,
    );
    const validUntil = new Date(
      startsAt.getTime() +
        (durationMinutes + this.env.joinGraceMin) * 60_000,
    );
    return { validFrom, validUntil };
  }

  /**
   * Mint a link inside the caller's transaction. `occurrence` null ⇒ a
   * whole-meeting link; otherwise per-occurrence scope (FR-021). Returns the
   * persisted row + the raw URL (issuer-only).
   */
  async issue(
    tx: PrismaTx,
    params: {
      organizationId: string;
      meeting: Meeting;
      occurrence: MeetingOccurrence | null;
      role: 'HOST' | 'PARTICIPANT';
      createdByAccountId: string;
    },
  ): Promise<IssuedJoinLink> {
    const windowSource = params.occurrence ?? {
      startsAt: params.meeting.startedAt ?? new Date(),
      durationMinutes: params.meeting.durationMinutes,
    };
    const { validFrom, validUntil } = this.computeWindow(
      windowSource.startsAt,
      windowSource.durationMinutes,
    );

    const token = await this.tokens.signMeetingJoinToken(
      {
        mid: params.meeting.id,
        oid: params.occurrence?.id,
        org: params.organizationId,
        role: params.role,
      },
      validUntil,
    );

    const link = await tx.joinLink.create({
      data: {
        organizationId: params.organizationId,
        meetingId: params.meeting.id,
        occurrenceId: params.occurrence?.id ?? null,
        role: params.role,
        tokenHash: hashToken(token),
        validFrom,
        validUntil,
        createdByAccountId: params.createdByAccountId,
      },
    });

    return { link, url: this.buildUrl(token, params.role) };
  }

  buildUrl(token: string, role: 'HOST' | 'PARTICIPANT'): string {
    const base = this.env.meetingsJoinBaseUrl.replace(/\/+$/, '');
    const params = new URLSearchParams({ token, role });
    return `${base}/join?${params.toString()}`;
  }

  /**
   * Verify a raw join token for an EXPECTED role. Re-checks signature/purpose,
   * the DB row (existence by tokenHash, scope match, revocation, window).
   * Returns typed errors per contracts/join-links.md. `enforceWindow`:
   * - 'state'  → throws 409 MEETING_NOT_STARTED/ENDED/CANCELLED on closed window
   *              (participant/host join);
   * - 'none'   → does not throw on window; caller derives joinState (resolve).
   */
  async verify(
    token: string,
    expectedRole: 'HOST' | 'PARTICIPANT',
    enforceWindow: 'state' | 'none',
    options: { passcode?: string | undefined } = {},
  ): Promise<VerifiedJoinLink & { joinState: JoinState }> {
    const payload = await this.tokens.verifyMeetingJoinToken(
      token,
      expectedRole,
    );
    if (payload === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_INVALID',
        'The join link is not valid',
      );
    }

    const link = await this.prisma.joinLink.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (link === null || link.role !== expectedRole) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_INVALID',
        'The join link is not valid',
      );
    }

    // Scope: the token's claimed meeting/occurrence must match the row (FR-018).
    if (
      link.meetingId !== payload.mid ||
      (link.occurrenceId ?? undefined) !== payload.oid
    ) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'LINK_SCOPE_MISMATCH',
        'This link is for a different meeting',
      );
    }

    if (link.revokedAt !== null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_REVOKED',
        'This meeting link is no longer valid — it was revoked',
      );
    }

    // Feature 028 — the PASSCODE gate (FR-002, DB-authoritative + null-guarded). When the
    // link row carries a passcodeHash the supplied passcode MUST sha256-match it; a legacy
    // passcode-less link (passcodeHash null) keeps working unchanged (FR-009). The token
    // `pcr` claim is a HINT only — this reads the authoritative column. The binding gate is
    // identity-keyed and runs at redemption (enforceBinding), since the redeemer's identity
    // is only known after the guest/host is resolved.
    if (!this.passcodeMatches(link.passcodeHash, options.passcode)) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PASSCODE_INVALID',
        'The meeting passcode is incorrect',
      );
    }

    const meeting = await this.prisma.meeting.findUnique({
      where: { id: link.meetingId },
    });
    if (meeting === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'JOIN_LINK_INVALID',
        'The join link is not valid',
      );
    }
    const occurrence =
      link.occurrenceId !== null
        ? await this.prisma.meetingOccurrence.findUnique({
            where: { id: link.occurrenceId },
          })
        : null;

    const joinState = this.computeJoinState(link, meeting, occurrence);

    if (enforceWindow === 'state') {
      this.assertJoinable(joinState, occurrence ?? meeting);
    }

    return { link, meeting, occurrence, joinState };
  }

  /**
   * Feature 028 — the DB-authoritative passcode gate (FR-002). A link with a
   * passcodeHash requires the supplied passcode to sha256-match; a null hash = no gate
   * (backward-compatible — a legacy link keeps working). An undefined/empty supplied
   * value on a gated link is a refusal.
   */
  passcodeMatches(passcodeHash: string | null, supplied: string | undefined): boolean {
    if (passcodeHash === null) return true;
    if (supplied === undefined || supplied.length === 0) return false;
    return hashToken(supplied) === passcodeHash;
  }

  /**
   * Feature 028 — the single-identity binding gate (FR-003), enforced at REDEMPTION
   * because the redeemer's resolvedIdentityKey is only known after the guest/host is
   * resolved. `link.boundInviteeId` null → UNBOUND (no gate; legacy link unaffected).
   * Otherwise a compare-and-set claims the binding for the FIRST redeemer
   * (bindingConsumedByIdentityKey null → set to THIS identity); the SAME identity is
   * idempotent (ALREADY); a DIFFERENT identity is a VIOLATION (the caller refuses 403
   * LINK_BINDING_VIOLATION). The CAS is a conditional updateMany so two concurrent
   * first-redeemers cannot both win.
   */
  async enforceBinding(
    linkId: string,
    resolvedIdentityKey: string,
  ): Promise<BindingOutcome> {
    const link = await this.prisma.joinLink.findUnique({ where: { id: linkId } });
    if (link === null || link.boundInviteeId === null) return { kind: 'UNBOUND' };

    if (link.bindingConsumedByIdentityKey === resolvedIdentityKey) {
      return { kind: 'ALREADY' };
    }
    if (link.bindingConsumedByIdentityKey !== null) {
      return { kind: 'VIOLATION' };
    }
    const result = await this.prisma.joinLink.updateMany({
      where: { id: linkId, bindingConsumedByIdentityKey: null },
      data: {
        bindingConsumedByIdentityKey: resolvedIdentityKey,
        bindingConsumedAt: new Date(),
      },
    });
    if (result.count === 1) return { kind: 'CONSUMED' };
    const fresh = await this.prisma.joinLink.findUnique({ where: { id: linkId } });
    if (fresh?.bindingConsumedByIdentityKey === resolvedIdentityKey) {
      return { kind: 'ALREADY' };
    }
    return { kind: 'VIOLATION' };
  }

  /** Revoke a link (idempotent at the caller; throws if already revoked). */
  async revokeById(
    tx: PrismaTx,
    organizationId: string,
    linkId: string,
  ): Promise<JoinLink> {
    const existing = await this.prisma.joinLink.findFirst({
      where: { id: linkId, organizationId },
    });
    if (existing === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (existing.revokedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'JOIN_LINK_REVOKED',
        'The link is already revoked (Article XII)',
      );
    }
    const result = await tx.joinLink.update({
      where: { id: linkId },
      data: { revokedAt: new Date() },
    });
    return result;
  }

  computeJoinState(
    link: JoinLink,
    meeting: Meeting,
    occurrence: MeetingOccurrence | null,
  ): JoinState {
    if (
      meeting.status === 'CANCELLED' ||
      occurrence?.status === 'CANCELLED' ||
      occurrence?.status === 'SKIPPED'
    ) {
      return 'CANCELLED';
    }
    if (meeting.status === 'ENDED' || occurrence?.status === 'ENDED') {
      return 'ENDED';
    }
    const now = new Date();
    if (now < link.validFrom) return 'NOT_YET_STARTED';
    if (now > link.validUntil) return 'ENDED';
    return 'OPEN';
  }

  private assertJoinable(
    joinState: JoinState,
    target: { startsAt: Date; timezone: string } | Meeting,
  ): void {
    if (joinState === 'OPEN') return;
    const startsAt =
      'startsAt' in target && target.startsAt instanceof Date
        ? target.startsAt
        : null;
    const timezone = 'timezone' in target ? target.timezone : 'UTC';
    const details =
      startsAt !== null
        ? { startsAt: startsAt.toISOString(), timezone }
        : undefined;
    if (joinState === 'CANCELLED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_CANCELLED',
        'This meeting was cancelled',
        details !== undefined ? { details } : {},
      );
    }
    if (joinState === 'ENDED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MEETING_ENDED',
        'This meeting has ended',
        details !== undefined ? { details } : {},
      );
    }
    // NOT_YET_STARTED
    throw new AppException(
      HttpStatus.CONFLICT,
      'MEETING_NOT_STARTED',
      'This meeting has not started yet',
      details !== undefined ? { details } : {},
    );
  }
}

export type JoinState = 'OPEN' | 'NOT_YET_STARTED' | 'ENDED' | 'CANCELLED';
