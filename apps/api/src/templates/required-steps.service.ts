import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MeetingRequiredStep, PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TemplateEvents, type TemplateActor } from '../audit/template-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  TEMPLATE_CONSENT_GATE_PORT,
  type TemplateConsentGatePort,
} from './consent-gate.port.js';
import {
  ATTENDANCE_VERDICT_PORT,
  type AttendanceVerdictPort,
} from './attendance-verdict.port.js';
import {
  IDENTITY_VERDICT_PORT,
  type IdentityVerdictPort,
} from './identity-verdict.port.js';
import { toMeetingRequiredStepDto } from './templates.mappers.js';
import type {
  MeetingRequiredStepDto,
  RequiredStepListDto,
  RequiredStepTypeDto,
} from './dto/templates.dto.js';

const REQUIRED_STEP_TYPES = new Set<string>([
  'INTAKE',
  'CONSENT',
  'IDENTITY_CHECK',
  'ATTENDANCE',
  'CERTIFICATE',
  // Feature 031 — tele-therapy crisis safety. LOCATION + EMERGENCY_CONTACT are satisfied by the
  // crisis-safety capture (the guarded PENDING→SATISFIED updateMany in crisis-safety.service.ts);
  // a host `satisfy` of these routes to the safe-default 'RECORDED' verdict here (no backing port).
  'LOCATION',
  'EMERGENCY_CONTACT',
]);

/** A principal that may act on a meeting's required steps (host/staff). */
export interface RequiredStepPrincipal {
  organizationId: string;
  meetingId: string;
  isHostToken: boolean;
  actor: TemplateActor;
}

/** The minimal context a consuming service passes to the gate (the recording-start path). */
export interface GateContext {
  organizationId: string;
  meetingId: string;
  actor: TemplateActor;
  correlationId: string;
}

/**
 * T030 — the required-step gate + idempotent satisfy + blocked-bypass refusal
 * (US2/FR-014..FR-019). The gate (requireSatisfied) is composed INSIDE the consuming
 * services (recording-start) before a dependent action; satisfy is the public
 * endpoint. Raw PrismaClient scoped by the token's `org` claim throughout (the
 * 004/006/008 split). Enforcement holds via the consent seam's safe default before
 * 012/013 bind (SC-010): the row + the block + the record are owned here; the verdict
 * source is the seam.
 */
@Injectable()
export class RequiredStepsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(TEMPLATE_CONSENT_GATE_PORT)
    private readonly consentGate: TemplateConsentGatePort,
    @Inject(ATTENDANCE_VERDICT_PORT)
    private readonly attendanceVerdict: AttendanceVerdictPort,
    @Inject(IDENTITY_VERDICT_PORT)
    private readonly identityVerdict: IdentityVerdictPort,
  ) {}

  /**
   * The GATE a dependent action calls BEFORE proceeding. No such required step ⇒
   * proceed (the meeting was not created from a template, or that step is not
   * required). PENDING ⇒ refuse 409 + emit template.required_step_blocked. SATISFIED
   * ⇒ proceed.
   */
  async requireSatisfied(
    ctx: GateContext,
    stepType: RequiredStepTypeDto,
    attemptedAction: string,
  ): Promise<void> {
    const row = await this.prisma.meetingRequiredStep.findFirst({
      where: {
        organizationId: ctx.organizationId,
        meetingId: ctx.meetingId,
        stepType,
      },
    });
    if (row === null) return; // not a required step on this meeting — proceed.
    if (row.status === 'SATISFIED') return;

    await this.audit.record(
      TemplateEvents.requiredStepBlocked({
        organizationId: ctx.organizationId,
        actor: ctx.actor,
        meetingId: ctx.meetingId,
        stepType,
        attemptedAction,
        reason: 'not_satisfied',
        correlationId: ctx.correlationId,
      }),
    );
    throw new AppException(
      HttpStatus.CONFLICT,
      'REQUIRED_STEP_NOT_SATISFIED',
      `Required step ${stepType} is not satisfied`,
    );
  }

  /**
   * Satisfy a required step (the public endpoint). Resolves the host/staff token
   * (default-deny → 403), composes the backing verdict (CONSENT → the 012 seam;
   * the others → the safe-default 'RECORDED'), refuses a BLOCKED bypass (403 +
   * audit; the row stays PENDING — the BLOCKED enum is reserved), and idempotently
   * flips PENDING→SATISFIED, emitting template.required_step_satisfied ONCE on the
   * transition.
   */
  async satisfy(input: {
    sessionToken: string;
    meetingId: string;
    stepType: string;
    correlationId?: string;
  }): Promise<MeetingRequiredStepDto> {
    const stepType = this.validateStepType(input.stepType);
    const principal = await this.resolvePrincipal(input.sessionToken, input.meetingId);
    this.requireHostOrStaff(principal);
    const corr = input.correlationId ?? newCorrelationId();

    const row = await this.prisma.meetingRequiredStep.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        stepType,
      },
    });
    if (row === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'TEMPLATE_NOT_FOUND',
        'No such required step on this meeting',
      );
    }

    // Idempotent: an already-SATISFIED step returns the same body, no second event.
    if (row.status === 'SATISFIED') {
      return toMeetingRequiredStepDto(row);
    }

    // Compose the backing verdict.
    const { outcome, source } = await this.evaluateVerdict(
      principal.meetingId,
      stepType,
    );
    if (outcome === 'BLOCKED') {
      await this.audit.record(
        TemplateEvents.requiredStepBlocked({
          organizationId: principal.organizationId,
          actor: principal.actor,
          meetingId: principal.meetingId,
          stepType,
          attemptedAction: 'satisfy',
          reason: 'verdict_blocked',
          correlationId: corr,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'REQUIRED_STEP_BYPASS_DENIED',
        `Required step ${stepType} cannot be satisfied — the backing verdict is BLOCKED`,
      );
    }

    // Guarded transition PENDING→SATISFIED (idempotent — a concurrent satisfy is a no-op).
    const updated = await this.prisma.meetingRequiredStep.updateMany({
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
        satisfactionSource: source,
        correlationId: corr,
      },
    });

    if (updated.count === 1) {
      await this.audit.record(
        TemplateEvents.requiredStepSatisfied({
          organizationId: principal.organizationId,
          actor: principal.actor,
          meetingId: principal.meetingId,
          stepType,
          satisfactionSource: source,
          correlationId: corr,
        }),
      );
    }

    const fresh = await this.prisma.meetingRequiredStep.findUniqueOrThrow({
      where: { id: row.id },
    });
    return toMeetingRequiredStepDto(fresh);
  }

  /** List a meeting's required-step states (the host checklist). NOT audited (self-read). */
  async listSteps(input: {
    sessionToken: string;
    meetingId: string;
  }): Promise<RequiredStepListDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, input.meetingId);
    const rows = await this.prisma.meetingRequiredStep.findMany({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      meetingId: principal.meetingId,
      steps: rows.map((r: MeetingRequiredStep) => toMeetingRequiredStepDto(r)),
    };
  }

  // --- helpers ---------------------------------------------------------------

  private async evaluateVerdict(
    meetingId: string,
    stepType: RequiredStepTypeDto,
  ): Promise<{ outcome: 'ALLOWED' | 'BLOCKED'; source: string }> {
    if (stepType === 'CONSENT') {
      const decision = await this.consentGate.evaluateForRequiredStep({
        meetingId,
        stepType,
      });
      return { outcome: decision.outcome, source: decision.source };
    }
    if (stepType === 'ATTENDANCE' || stepType === 'CERTIFICATE') {
      // Feature 013 owns the attendance/certificate verdict (the ATTENDANCE_VERDICT_PORT
      // seam): the safe-default adapter returns ALLOWED/'RECORDED' (unchanged) until 013
      // binds the real AttendanceVerdictAdapter (ALLOWED only once finalized/issued).
      const decision = await this.attendanceVerdict.evaluateForRequiredStep({
        meetingId,
        stepType,
      });
      return { outcome: decision.outcome, source: decision.source };
    }
    if (stepType === 'IDENTITY_CHECK') {
      // Feature 029 owns the IDENTITY_CHECK verdict (the IDENTITY_VERDICT_PORT seam): the
      // safe-default adapter returns ALLOWED/'RECORDED' (unchanged) until 029 binds the real
      // IdentityVerdictAdapter (ALLOWED only once a subject is VERIFIED — the SAME hasVerified
      // check the media join NO-ADMIT gate reads, so the two seams AGREE).
      const decision = await this.identityVerdict.evaluateForRequiredStep({
        meetingId,
        stepType,
      });
      return { outcome: decision.outcome, source: decision.source };
    }
    // INTAKE + the feature-031 LOCATION / EMERGENCY_CONTACT crisis-safety steps — the safe
    // default records and gates (no backing verdict port; the crisis-safety capture flips
    // LOCATION / EMERGENCY_CONTACT directly via its own guarded updateMany).
    return { outcome: 'ALLOWED', source: 'RECORDED' };
  }

  private validateStepType(value: string): RequiredStepTypeDto {
    if (!REQUIRED_STEP_TYPES.has(value)) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'TEMPLATE_NOT_FOUND',
        'Unknown required-step type',
      );
    }
    return value as RequiredStepTypeDto;
  }

  private requireHostOrStaff(principal: RequiredStepPrincipal): void {
    // Default-deny: only a host-scoped session token may satisfy a step (the staff
    // path). A participant/guest token is refused.
    if (!principal.isHostToken) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Only the host may satisfy a required step',
      );
    }
  }

  /** Resolve a `meeting_host`/`guest_session` token to a required-step principal. */
  private async resolvePrincipal(
    token: string,
    expectedMeetingId: string,
  ): Promise<RequiredStepPrincipal> {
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
        isHostToken: true,
        actor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw this.invalidToken();
      }
      const meeting = await this.meetingFromRef(guest.org, guest.meetingRef);
      if (meeting === null || meeting.id !== expectedMeetingId) throw this.invalidToken();
      return {
        organizationId: guest.org,
        meetingId: meeting.id,
        isHostToken: false,
        actor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    throw this.invalidToken();
  }

  private async meetingFromRef(
    org: string,
    meetingRef: string,
  ): Promise<{ id: string } | null> {
    // meetingRef is the meetingId (or meetingId:occurrenceId); take the meeting part.
    const meetingId = meetingRef.split(':')[0] ?? meetingRef;
    return this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: org },
      select: { id: true },
    });
  }

  private invalidToken(): AppException {
    return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'Invalid session token');
  }
}
