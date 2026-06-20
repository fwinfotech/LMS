import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { IdentityVerification, PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  IDENTITY_PROOFING_PORT,
  type IdentityProofingPort,
} from './identity-proofing.port.js';
import {
  IdentityVerificationEvents,
  type IdentityActor,
} from './identity-verification-events.js';
import type {
  IdentityVerificationDto,
  IdentityVerificationListDto,
} from './dto/identity-verification.dto.js';

/** A subject principal resolved from a 002 guest_session/meeting_host token (R6). */
interface IdentityPrincipal {
  organizationId: string;
  meetingId: string;
  subjectKey: string;
  subjectType: 'ACCOUNT' | 'GUEST';
  subjectAccountId: string | null;
  subjectGuestId: string | null;
  isHostToken: boolean;
  actor: IdentityActor;
}

/**
 * Feature 029 — the verified-identity service. Owns:
 *  - the PUBLIC verify surface (`@Public()`; the 002 guest_session/meeting_host token is
 *    verified IN-HANDLER via TokenService, scoped by the token's `org` claim through the RAW
 *    PrismaClient — NEVER the request-scoped TenantPrismaService; the 004/012/027/028 split);
 *  - {@link hasVerified}, the SINGLE source of truth both enforcement seams read (the media
 *    join NO-ADMIT gate + the host required-step verdict), so the two AGREE.
 *
 * verify() is server-authoritative + idempotent: it runs the IdentityProofingPort (the
 * deterministic mock), then upserts on the @@unique([org, meeting, subject]) (a duplicate verify
 * returns the SAME row — P2002-safe), transitions PENDING → VERIFIED | REJECTED (the DB
 * state-guard refuses any revert from VERIFIED), and audits started + verified/rejected PII-free.
 */
@Injectable()
export class IdentityVerificationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(IDENTITY_PROOFING_PORT)
    private readonly proofing: IdentityProofingPort,
  ) {}

  /**
   * The SINGLE hasVerified predicate (FR-001/FR-003). True iff a standing VERIFIED
   * IdentityVerification exists for (org, meeting, subject). Both enforcement seams read this so
   * the host-checklist verdict and the participant join-gate AGREE. Org-claim-scoped raw read.
   */
  async hasVerified(
    organizationId: string,
    meetingId: string,
    subjectKey: string,
  ): Promise<boolean> {
    const row = await this.prisma.identityVerification.findFirst({
      where: { organizationId, meetingId, subjectKey, status: 'VERIFIED' },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * Whether AT LEAST ONE subject on the meeting is VERIFIED (FR-003). The IDENTITY_CHECK
   * required step is SATISFIED only when this holds (a host cannot mark it satisfied otherwise).
   * The SAME table the per-subject hasVerified reads, so the verdict + the join-gate AGREE.
   */
  async hasAnyVerified(
    organizationId: string,
    meetingId: string,
  ): Promise<boolean> {
    const row = await this.prisma.identityVerification.findFirst({
      where: { organizationId, meetingId, status: 'VERIFIED' },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * Resolve a meeting's organizationId via the raw client (the gate adapters have only the
   * meetingId from the join/verdict input — they have no org claim). Returns null when the
   * meeting does not exist. Used by both real gate adapters before the org-scoped checks.
   */
  async organizationIdForMeeting(meetingId: string): Promise<string | null> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { organizationId: true },
    });
    return meeting?.organizationId ?? null;
  }

  /**
   * Whether the meeting carries an IDENTITY_CHECK required step (FR-008). A meeting WITHOUT one
   * is NOT identity-gated — both gate adapters resolve to ALLOWED so existing meetings are
   * unaffected. Org-claim-scoped raw read.
   */
  async meetingRequiresIdentity(
    organizationId: string,
    meetingId: string,
  ): Promise<boolean> {
    const row = await this.prisma.meetingRequiredStep.findFirst({
      where: { organizationId, meetingId, stepType: 'IDENTITY_CHECK' },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * Run the proofing ceremony for the calling subject (US1). Token-in-handler; idempotent on the
   * @@unique. A duplicate verify of an already-VERIFIED subject returns the same row, no second
   * event. Returns the PII-free record.
   */
  async verify(
    meetingId: string,
    input: { sessionToken: string; challenge?: string; correlationId?: string },
  ): Promise<IdentityVerificationDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();

    // The existing row (if any) for this (org, meeting, subject) — the idempotency anchor.
    const existing = await this.prisma.identityVerification.findUnique({
      where: {
        organizationId_meetingId_subjectKey: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
        },
      },
    });

    // Idempotent: an already-terminal (VERIFIED) row is returned unchanged (no re-proof, no
    // second event; the DB state-guard would refuse a revert anyway).
    if (existing !== null && existing.status === 'VERIFIED') {
      return this.toDto(existing);
    }

    // Ensure a PENDING row exists (audit started ONCE on first creation), idempotent on @@unique.
    const pending = await this.ensurePending(principal, existing, corr);

    // Run the deterministic proofing port (NO live vendor, NO PII).
    const result = await this.proofing.proof({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      subjectType: principal.subjectType,
      subjectKey: principal.subjectKey,
      challenge: input.challenge ?? null,
      correlationId: corr,
    });

    // Guarded transition PENDING → VERIFIED | REJECTED (the DB state-guard backstops a revert).
    const nextStatus = result.verified ? 'VERIFIED' : 'REJECTED';
    const updated = await this.prisma.identityVerification.update({
      where: { id: pending.id },
      data: {
        status: nextStatus,
        method: result.method,
        ...(result.verified
          ? { verifiedAt: new Date() }
          : { rejectedReason: result.rejectedReason }),
        correlationId: corr,
      },
    });

    if (updated.status === 'VERIFIED') {
      await this.audit.record(
        IdentityVerificationEvents.verified({
          organizationId: principal.organizationId,
          actor: principal.actor,
          verificationId: updated.id,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
          method: updated.method,
          correlationId: corr,
        }),
      );
    } else {
      await this.audit.record(
        IdentityVerificationEvents.rejected({
          organizationId: principal.organizationId,
          actor: principal.actor,
          verificationId: updated.id,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
          reason: updated.rejectedReason,
          correlationId: corr,
        }),
      );
    }
    return this.toDto(updated);
  }

  /** Read the calling subject's own current verification status (a self-read, not audited). */
  async getStatus(
    meetingId: string,
    sessionToken: string,
  ): Promise<IdentityVerificationDto | null> {
    const principal = await this.resolvePrincipal(sessionToken, meetingId);
    const row = await this.prisma.identityVerification.findUnique({
      where: {
        organizationId_meetingId_subjectKey: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
        },
      },
    });
    return row === null ? null : this.toDto(row);
  }

  /** List a meeting's identity-verification records (the admin evidence read). Raw, org-scoped. */
  async listForMeeting(
    organizationId: string,
    meetingId: string,
  ): Promise<IdentityVerificationListDto> {
    const rows = await this.prisma.identityVerification.findMany({
      where: { organizationId, meetingId },
      orderBy: { createdAt: 'asc' },
    });
    return { meetingId, verifications: rows.map((r) => this.toDto(r)) };
  }

  // --- helpers ----------------------------------------------------------------

  /**
   * Ensure a PENDING IdentityVerification exists for (org, meeting, subject) and emit
   * identity_verification.started ONCE on its first creation. Idempotent on the @@unique (a
   * concurrent create → P2002 → return the existing row, no duplicate event).
   */
  private async ensurePending(
    principal: IdentityPrincipal,
    existing: IdentityVerification | null,
    corr: string,
  ): Promise<IdentityVerification> {
    if (existing !== null) return existing;
    try {
      const created = await this.prisma.identityVerification.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
          subjectType: principal.subjectType,
          subjectAccountId: principal.subjectAccountId,
          subjectGuestId: principal.subjectGuestId,
          status: 'PENDING',
          correlationId: corr,
        },
      });
      await this.audit.record(
        IdentityVerificationEvents.started({
          organizationId: principal.organizationId,
          actor: principal.actor,
          verificationId: created.id,
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
          correlationId: corr,
        }),
      );
      return created;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A concurrent verify already created the row — return it (idempotent, no 2nd event).
        return this.prisma.identityVerification.findUniqueOrThrow({
          where: {
            organizationId_meetingId_subjectKey: {
              organizationId: principal.organizationId,
              meetingId: principal.meetingId,
              subjectKey: principal.subjectKey,
            },
          },
        });
      }
      throw error;
    }
  }

  private toDto(v: IdentityVerification): IdentityVerificationDto {
    return {
      id: v.id,
      meetingId: v.meetingId,
      subjectKey: v.subjectKey,
      status: v.status,
      method: v.method,
      rejectedReason: v.rejectedReason,
      verifiedAt: v.verifiedAt?.toISOString() ?? null,
      createdAt: v.createdAt.toISOString(),
    };
  }

  /** Resolve a `guest_session`/`meeting_host` token to an identity principal (R6). */
  private async resolvePrincipal(
    token: string,
    expectedMeetingId: string,
  ): Promise<IdentityPrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw this.invalidToken();
      }
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      if (meetingId !== expectedMeetingId) throw this.invalidToken();
      return {
        organizationId: guest.org,
        meetingId,
        subjectKey: `guest:${identity.id}`,
        subjectType: 'GUEST',
        subjectAccountId: null,
        subjectGuestId: identity.id,
        isHostToken: false,
        actor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({ where: { id: host.mid } });
      if (
        meeting === null ||
        meeting.organizationId !== host.org ||
        meeting.id !== expectedMeetingId
      ) {
        throw this.invalidToken();
      }
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        subjectKey: `acct:${meeting.hostAccountId}`,
        subjectType: 'ACCOUNT',
        subjectAccountId: meeting.hostAccountId,
        subjectGuestId: null,
        isHostToken: true,
        actor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw this.invalidToken();
  }

  private async meetingIdFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<string> {
    const meetingId = meetingRef.split(':')[0] ?? meetingRef;
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingId, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw this.invalidToken();
  }

  private invalidToken(): AppException {
    return new AppException(
      HttpStatus.FORBIDDEN,
      'INVALID_TOKEN',
      'The session token is invalid for this meeting',
    );
  }
}
