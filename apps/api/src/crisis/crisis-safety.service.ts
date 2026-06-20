import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PatientSafetyContext, PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { CrisisEvents, type CrisisActor } from '../audit/crisis-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { toSafetyContextResult } from './crisis.mappers.js';
import type { SafetyContextResultDto } from './dto/crisis.dto.js';

/** A participant/host principal resolved from a 002 guest_session/meeting_host token (R6). */
export interface CrisisPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  subjectKey: string;
  subjectAccountId: string | null;
  isHostToken: boolean;
  actor: CrisisActor;
}

/**
 * Feature 031 — the PUBLIC participant crisis-safety capture surface (US1). `@Public()`; the 002
 * meeting_host/guest_session token is verified IN-HANDLER (raw client, scoped by the token's `org`
 * claim — the 004/012/027/028/029 split); never `@OrgScoped`. The patient supplies their physical
 * LOCATION + an EMERGENCY_CONTACT before joining; the join is GATED until both are captured (the
 * media CRISIS_READINESS gate). Each capture upserts the MUTABLE PatientSafetyContext (idempotent —
 * a second POST upserts, no dup) and flips the matching MeetingRequiredStep PENDING→SATISFIED via a
 * guarded updateMany (the 011 required-step machinery). PII (location text / phone / name) is
 * retained on the row but NEVER copied into an audit payload (FR-007).
 *
 * Shared by the escalation service + the readiness gate adapter (the resolvePrincipal + the
 * safety-context reads live here, the single org-claim-scoped source).
 */
@Injectable()
export class CrisisSafetyService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
  ) {}

  /** Capture the patient's physical location (US1); flips the LOCATION required step. */
  async captureLocation(
    meetingId: string,
    input: { sessionToken: string; physicalLocationText: string; correlationId?: string },
  ): Promise<SafetyContextResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();

    const row = await this.upsertContext(principal, corr, {
      physicalLocationText: input.physicalLocationText,
    });

    const satisfied = await this.satisfyStep(principal, 'LOCATION', corr);

    await this.audit.record(
      CrisisEvents.locationCaptured({
        organizationId: principal.organizationId,
        actor: principal.actor,
        meetingId: principal.meetingId,
        subjectKey: principal.subjectKey,
        requiredStepSatisfied: satisfied,
        correlationId: corr,
      }),
    );

    return toSafetyContextResult(row);
  }

  /** Capture the emergency contact (US1); flips the EMERGENCY_CONTACT required step. */
  async captureEmergencyContact(
    meetingId: string,
    input: {
      sessionToken: string;
      emergencyContactName: string;
      emergencyContactPhone: string;
      emergencyContactRelationship?: string;
      correlationId?: string;
    },
  ): Promise<SafetyContextResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();

    const row = await this.upsertContext(principal, corr, {
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      ...(input.emergencyContactRelationship !== undefined
        ? { emergencyContactRelationship: input.emergencyContactRelationship }
        : {}),
    });

    const satisfied = await this.satisfyStep(principal, 'EMERGENCY_CONTACT', corr);

    await this.audit.record(
      CrisisEvents.emergencyContactCaptured({
        organizationId: principal.organizationId,
        actor: principal.actor,
        meetingId: principal.meetingId,
        subjectKey: principal.subjectKey,
        requiredStepSatisfied: satisfied,
        correlationId: corr,
      }),
    );

    return toSafetyContextResult(row);
  }

  // --- internals (shared with the escalation service + the gate adapter) -----

  /**
   * Idempotent upsert of the per-(meeting, subject) PatientSafetyContext (FR-002). A capture
   * supplies only its own fields; the OTHER capture's fields are preserved (the upsert update
   * touches only the supplied columns). The PII columns are written but NEVER audited.
   */
  private async upsertContext(
    principal: CrisisPrincipal,
    corr: string,
    fields: {
      physicalLocationText?: string;
      emergencyContactName?: string;
      emergencyContactPhone?: string;
      emergencyContactRelationship?: string;
    },
  ): Promise<PatientSafetyContext> {
    return this.prisma.patientSafetyContext.upsert({
      where: {
        meetingId_subjectKey: {
          meetingId: principal.meetingId,
          subjectKey: principal.subjectKey,
        },
      },
      create: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
        subjectKey: principal.subjectKey,
        // physicalLocationText is NOT NULL — a location-only first capture provides it; an
        // emergency-contact-first capture falls back to '' (the LOCATION step stays PENDING).
        physicalLocationText: fields.physicalLocationText ?? '',
        ...(fields.emergencyContactName !== undefined
          ? { emergencyContactName: fields.emergencyContactName }
          : {}),
        ...(fields.emergencyContactPhone !== undefined
          ? { emergencyContactPhone: fields.emergencyContactPhone }
          : {}),
        ...(fields.emergencyContactRelationship !== undefined
          ? { emergencyContactRelationship: fields.emergencyContactRelationship }
          : {}),
        capturedByAccountId: principal.subjectAccountId,
        correlationId: corr,
      },
      update: {
        ...(fields.physicalLocationText !== undefined
          ? { physicalLocationText: fields.physicalLocationText }
          : {}),
        ...(fields.emergencyContactName !== undefined
          ? { emergencyContactName: fields.emergencyContactName }
          : {}),
        ...(fields.emergencyContactPhone !== undefined
          ? { emergencyContactPhone: fields.emergencyContactPhone }
          : {}),
        ...(fields.emergencyContactRelationship !== undefined
          ? { emergencyContactRelationship: fields.emergencyContactRelationship }
          : {}),
        correlationId: corr,
      },
    });
  }

  /**
   * Guarded PENDING→SATISFIED flip of a crisis required step (the 011 machinery). No-op when the
   * meeting carries no such step (a non-therapy meeting) OR it is already SATISFIED (idempotent).
   * Returns whether the step is satisfied AFTER the flip.
   */
  private async satisfyStep(
    principal: CrisisPrincipal,
    stepType: 'LOCATION' | 'EMERGENCY_CONTACT',
    corr: string,
  ): Promise<boolean> {
    const row = await this.prisma.meetingRequiredStep.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        stepType,
      },
      select: { id: true, status: true },
    });
    if (row === null) return false; // not a required step on this meeting.
    if (row.status === 'SATISFIED') return true;

    await this.prisma.meetingRequiredStep.updateMany({
      where: {
        id: row.id,
        organizationId: principal.organizationId,
        status: 'PENDING',
      },
      data: {
        status: 'SATISFIED',
        satisfiedByActorType: principal.actor.actorType,
        satisfiedByAccountId:
          principal.actor.actorType === 'ACCOUNT' ? principal.actor.actorAccountId : null,
        satisfiedByGuestId:
          principal.actor.actorType === 'GUEST' ? principal.actor.actorGuestId : null,
        satisfiedAt: new Date(),
        satisfactionSource: 'CRISIS_SAFETY_CAPTURED',
        correlationId: corr,
      },
    });
    return true;
  }

  /** The unsatisfied crisis safety steps on a meeting (org-claim-scoped raw read, gate input). */
  async unsatisfiedSafetySteps(
    organizationId: string,
    meetingId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.meetingRequiredStep.findMany({
      where: {
        organizationId,
        meetingId,
        stepType: { in: ['LOCATION', 'EMERGENCY_CONTACT'] },
      },
      select: { stepType: true, status: true },
    });
    return rows
      .filter((r) => r.status !== 'SATISFIED')
      .map((r) => r.stepType as string);
  }

  /** Resolve a meeting's organizationId via the raw client (the gate adapter has only meetingId). */
  async organizationIdForMeeting(meetingId: string): Promise<string | null> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { organizationId: true },
    });
    return meeting?.organizationId ?? null;
  }

  /** The captured safety context for (meeting, subject), or null (used by escalation snapshot). */
  async findContext(
    organizationId: string,
    meetingId: string,
    subjectKey: string,
  ): Promise<PatientSafetyContext | null> {
    return this.prisma.patientSafetyContext.findFirst({
      where: { organizationId, meetingId, subjectKey },
    });
  }

  /** Resolve a `guest_session`/`meeting_host` token to a crisis principal (R6). PUBLIC plane. */
  async resolvePrincipal(
    token: string,
    expectedMeetingId: string,
  ): Promise<CrisisPrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw invalidToken();
      }
      const meeting = await this.meetingFromRef(guest.org, guest.meetingRef);
      if (meeting === null || meeting.id !== expectedMeetingId) throw invalidToken();
      return {
        organizationId: guest.org,
        meetingId: meeting.id,
        occurrenceId: occurrenceRefOrNull(guest.meetingRef, meeting.id),
        subjectKey: `guest:${identity.id}`,
        subjectAccountId: null,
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
        throw invalidToken();
      }
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        subjectKey: `acct:${meeting.hostAccountId}`,
        subjectAccountId: meeting.hostAccountId,
        isHostToken: true,
        actor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  private async meetingFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<{ id: string } | null> {
    const meetingId = meetingRef.split(':')[0] ?? meetingRef;
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingId, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) {
      return this.prisma.meeting.findFirst({
        where: { id: occurrence.meetingId, organizationId },
        select: { id: true },
      });
    }
    return null;
  }
}

function invalidToken(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  const ref = meetingRef.split(':')[1];
  return ref !== undefined && ref !== meetingId ? ref : null;
}
