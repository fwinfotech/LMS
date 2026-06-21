import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ConsentPolicyVersion, OrgRole, PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ConsentEvents, type ConsentActor } from '../audit/consent-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { subjectRoleFor } from './consent-subject.js';
import type {
  ConsentDecisionResultDto,
  RequiredConsentDto,
  RequiredConsentItemDto,
} from './dto/consent-decision.dto.js';

/** A participant principal resolved from a 002 guest_session/meeting_host token (R6). */
interface ConsentPrincipal {
  organizationId: string;
  meetingId: string;
  subjectKey: string;
  subjectType: 'ACCOUNT' | 'GUEST';
  subjectAccountId: string | null;
  subjectGuestId: string | null;
  role: OrgRole | null;
  isHostToken: boolean;
  actor: ConsentActor;
}

/**
 * T020/T057 — the PUBLIC participant consent surface (US1/US4). `@Public()`; the 002
 * meeting_host/guest_session token is verified IN-HANDLER (raw client, scoped by the
 * token's `org` claim — the 004/006/008/010/011 split); never `@OrgScoped`. The subject
 * acts for THEMSELVES (no org permission). getRequired (the join prompt), accept (immutable
 * ACCEPT for the currently-effective version; a stale id → 409), decline (immutable DECLINE;
 * held), and self-service withdraw. Every decision is an immutable ConsentRecord through the
 * 009-hash-chained recorder; a change of mind is a NEW row (append-only).
 */
@Injectable()
export class ConsentSessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  /** The meeting's required-consent determination for the calling subject (US1). */
  async getRequired(
    meetingId: string,
    sessionToken: string,
  ): Promise<RequiredConsentDto> {
    const principal = await this.resolvePrincipal(sessionToken, meetingId);
    const meeting = await this.loadMeeting(principal);
    const requirement = await this.requirements.forMeeting(meeting);
    const evaluation = await this.evaluator.evaluate({
      organizationId: principal.organizationId,
      subject: { subjectKey: principal.subjectKey, role: principal.role },
      requiredPolicyKeys: requirement.requiredPolicyKeys,
    });
    const items: RequiredConsentItemDto[] = evaluation.items.map((item) => ({
      policyId: item.policy.id,
      policyKey: item.policy.key,
      vertical: item.policy.vertical,
      requiredVersionId: item.effectiveVersion.id,
      version: item.effectiveVersion.version,
      bodyI18nKey: item.effectiveVersion.bodyI18nKey,
      bodyByLocale: this.bodyByLocaleOf(item.effectiveVersion),
      acknowledgmentLabelI18nKey: item.effectiveVersion.acknowledgmentLabelI18nKey,
      standing: item.standing,
    }));
    return {
      meetingId: principal.meetingId,
      items,
      allSatisfied: evaluation.allSatisfied,
    };
  }

  /** Record an immutable ACCEPT for the currently-effective version (US1-AS1). */
  async accept(
    meetingId: string,
    input: {
      sessionToken: string;
      policyVersionId: string;
      correlationId?: string;
      // Feature 023 — acknowledgment provenance (additive, optional, persisted onto the record).
      presentedLocale?: string;
      acknowledgmentText?: string;
      acknowledgmentMethod?: string;
    },
  ): Promise<ConsentDecisionResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();
    const version = await this.requireEffectiveVersion(
      principal.organizationId,
      input.policyVersionId,
    );
    const record = await this.createRecord(principal, version, 'ACCEPT', corr, {
      ...(input.presentedLocale !== undefined ? { presentedLocale: input.presentedLocale } : {}),
      ...(input.acknowledgmentText !== undefined ? { acknowledgmentText: input.acknowledgmentText } : {}),
      ...(input.acknowledgmentMethod !== undefined ? { acknowledgmentMethod: input.acknowledgmentMethod } : {}),
    });
    await this.audit.record(
      ConsentEvents.accepted({
        organizationId: principal.organizationId,
        actor: principal.actor,
        recordId: record.id,
        policyId: version.policyId,
        version: version.version,
        subjectKey: principal.subjectKey,
        meetingId: principal.meetingId,
        onBehalfBasis: null,
        correlationId: corr,
      }),
    );
    return this.toResult(principal, record.id, 'ACCEPT', version, corr);
  }

  /** Record an immutable DECLINE (held in lobby; entry blocked) (US1-AS2). */
  async decline(
    meetingId: string,
    input: {
      sessionToken: string;
      policyVersionId: string;
      reason?: string;
      correlationId?: string;
    },
  ): Promise<ConsentDecisionResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();
    const version = await this.requireEffectiveVersion(
      principal.organizationId,
      input.policyVersionId,
    );
    const record = await this.createRecord(principal, version, 'DECLINE', corr);
    await this.audit.record(
      ConsentEvents.declined({
        organizationId: principal.organizationId,
        actor: principal.actor,
        recordId: record.id,
        policyId: version.policyId,
        version: version.version,
        subjectKey: principal.subjectKey,
        meetingId: principal.meetingId,
        correlationId: corr,
      }),
    );
    return this.toResult(principal, record.id, 'DECLINE', version, corr);
  }

  /**
   * Self-service withdrawal (US4): an immutable WITHDRAW for the subject's standing consent
   * for `policyId` (the prior ACCEPT is retained; invalidated going forward). Idempotent in
   * effect — a withdraw with no outstanding accept records the no-op-effect and returns the
   * standing (R10). The host is notified (a non-reshaping realtime push).
   */
  async withdraw(
    meetingId: string,
    input: { sessionToken: string; policyId: string; correlationId?: string },
  ): Promise<ConsentDecisionResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken, meetingId);
    const corr = input.correlationId ?? newCorrelationId();
    const version = await this.requireEffectiveVersionForPolicy(
      principal.organizationId,
      input.policyId,
    );
    const record = await this.createRecord(principal, version, 'WITHDRAW', corr);
    await this.audit.record(
      ConsentEvents.withdrawn({
        organizationId: principal.organizationId,
        actor: principal.actor,
        recordId: record.id,
        policyId: version.policyId,
        version: version.version,
        subjectKey: principal.subjectKey,
        onBehalfBasis: null,
        correlationId: corr,
      }),
    );
    // The host is notified of an in-progress withdrawal (FR-016) via the meeting-keyed
    // consent.withdrawn audit event above — it lands on the host's session timeline (the
    // existing notification seam; no realtime DTO is reshaped). Re-entry requires a fresh
    // acceptance; in-session consent-gated actions are now BLOCKED via the US5 gates.
    return this.toResult(principal, record.id, 'WITHDRAW', version, corr);
  }

  // --- helpers ---------------------------------------------------------------

  private async createRecord(
    principal: ConsentPrincipal,
    version: ConsentPolicyVersion,
    decision: 'ACCEPT' | 'DECLINE' | 'WITHDRAW',
    correlationId: string,
    // Feature 023 — acknowledgment provenance (additive, optional; spread only when defined so
    // exactOptionalPropertyTypes is honored and legacy/unprovenanced rows stay null).
    provenance: {
      presentedLocale?: string;
      acknowledgmentText?: string;
      acknowledgmentMethod?: string;
    } = {},
  ) {
    return this.prisma.consentRecord.create({
      data: {
        organizationId: principal.organizationId,
        policyId: version.policyId,
        policyVersionId: version.id,
        decision,
        subjectType: principal.subjectType,
        subjectAccountId: principal.subjectAccountId,
        subjectGuestId: principal.subjectGuestId,
        subjectKey: principal.subjectKey,
        actorType: principal.subjectType,
        actorAccountId: principal.subjectAccountId,
        actorGuestId: principal.subjectGuestId,
        onBehalfBasis: null,
        relationship: null,
        meetingId: principal.meetingId,
        occurrenceId: null,
        ...(provenance.presentedLocale !== undefined
          ? { presentedLocale: provenance.presentedLocale }
          : {}),
        ...(provenance.acknowledgmentText !== undefined
          ? { acknowledgmentText: provenance.acknowledgmentText }
          : {}),
        ...(provenance.acknowledgmentMethod !== undefined
          ? { acknowledgmentMethod: provenance.acknowledgmentMethod }
          : {}),
        correlationId,
      },
    });
  }

  private async toResult(
    principal: ConsentPrincipal,
    recordId: string,
    decision: 'ACCEPT' | 'DECLINE' | 'WITHDRAW',
    version: ConsentPolicyVersion,
    _corr: string,
  ): Promise<ConsentDecisionResultDto> {
    void _corr;
    const meeting = await this.loadMeeting(principal);
    const requirement = await this.requirements.forMeeting(meeting);
    const evaluation = await this.evaluator.evaluate({
      organizationId: principal.organizationId,
      subject: { subjectKey: principal.subjectKey, role: principal.role },
      requiredPolicyKeys: requirement.requiredPolicyKeys,
    });
    return {
      recordId,
      decision,
      policyId: version.policyId,
      version: version.version,
      subjectKey: principal.subjectKey,
      createdAt: new Date().toISOString(),
      allSatisfied: evaluation.allSatisfied,
    };
  }

  /** The version must exist, belong to the org, and be the CURRENTLY-EFFECTIVE one for its
   * policy (an accept is version-pinned — a stale/superseded id → 409). */
  private async requireEffectiveVersion(
    organizationId: string,
    policyVersionId: string,
  ): Promise<ConsentPolicyVersion> {
    const version = await this.prisma.consentPolicyVersion.findFirst({
      where: { id: policyVersionId, organizationId },
    });
    if (version === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'CONSENT_POLICY_NOT_FOUND',
        'Consent policy version not found',
      );
    }
    const effective = await this.evaluator.currentlyEffectiveVersion(
      organizationId,
      version.policyId,
      new Date(),
    );
    if (effective === null || effective.id !== version.id) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONSENT_VERSION_CONFLICT',
        'This is not the currently-effective version of the policy',
      );
    }
    return version;
  }

  /** The currently-effective version of a policy (for a withdrawal targeting the policy). */
  private async requireEffectiveVersionForPolicy(
    organizationId: string,
    policyId: string,
  ): Promise<ConsentPolicyVersion> {
    const policy = await this.prisma.consentPolicy.findFirst({
      where: { id: policyId, organizationId },
      select: { id: true },
    });
    if (policy === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'CONSENT_POLICY_NOT_FOUND',
        'Consent policy not found',
      );
    }
    const effective = await this.evaluator.currentlyEffectiveVersion(
      organizationId,
      policyId,
      new Date(),
    );
    if (effective === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONSENT_VERSION_CONFLICT',
        'The policy has no currently-effective version',
      );
    }
    return effective;
  }

  private bodyByLocaleOf(version: ConsentPolicyVersion): Record<string, string> | null {
    const raw = version.bodyByLocale;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }

  private async loadMeeting(principal: ConsentPrincipal) {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Meeting not found');
    }
    return meeting;
  }

  /** Resolve a `guest_session`/`meeting_host` token to a consent principal (R6). */
  private async resolvePrincipal(
    token: string,
    expectedMeetingId: string,
  ): Promise<ConsentPrincipal> {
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
        role: null,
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
      const role = await subjectRoleFor(
        this.prisma,
        host.org,
        `acct:${meeting.hostAccountId}`,
      );
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        subjectKey: `acct:${meeting.hostAccountId}`,
        subjectType: 'ACCOUNT',
        subjectAccountId: meeting.hostAccountId,
        subjectGuestId: null,
        role: role ?? 'HOST',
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
      'The session token is not valid',
    );
  }
}
