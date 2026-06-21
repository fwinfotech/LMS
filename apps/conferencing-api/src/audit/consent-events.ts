import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T013 — typed consent audit-event constructors (feature 012, data-model.md §7).
 * Mirrors template-events.ts / file-events.ts: parameter shapes structurally EXCLUDE
 * the notice body / private content / tokens — only ids, key, version, vertical,
 * audienceRole, subjectKey, decision facts, onBehalfBasis, reason (FR-009/SC-010).
 * Every event flows through the existing AuditRecorder port (the live 009 hash-chained
 * store).
 *
 * Targets per data-model §7: a `ConsentPolicy` for policy_published / version_published /
 * policy_retired; a `ConsentRecord` for accepted / declined / withdrawn / erasure_requested;
 * a `Meeting` for join_denied.
 */

/** A consent actor — the resolved identity that acted, or SYSTEM. */
export type ConsentActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: ConsentActor,
): Pick<AuditEventInput, 'actorType' | 'actorAccountId' | 'actorGuestId'> {
  switch (actor.actorType) {
    case 'ACCOUNT':
      return { actorType: 'ACCOUNT', actorAccountId: actor.actorAccountId };
    case 'GUEST':
      return { actorType: 'GUEST', actorGuestId: actor.actorGuestId };
    case 'SYSTEM':
      return { actorType: 'SYSTEM' };
  }
}

function consentEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: ConsentActor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const ConsentEvents = {
  /** A new logical policy was authored (Admin → ConsentPolicy). Facts only. */
  policyPublished: (
    p: {
      actor: ConsentActor;
      policyId: string;
      key: string;
      vertical: string;
      audienceRole: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.policy_published',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentPolicy',
        targetId: p.policyId,
        correlationId: p.correlationId,
      },
      { newValue: { key: p.key, vertical: p.vertical, audienceRole: p.audienceRole } },
    ),

  /** A new version became published / superseded the prior (Admin → ConsentPolicy). */
  versionPublished: (
    p: {
      actor: ConsentActor;
      policyId: string;
      policyKey: string;
      version: number;
      effectiveFrom: string;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.version_published',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentPolicy',
        targetId: p.policyId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          policyKey: p.policyKey,
          version: p.version,
          effectiveFrom: p.effectiveFrom,
        },
      },
    ),

  /** A policy was retired (Admin → ConsentPolicy). */
  policyRetired: (
    p: { actor: ConsentActor; policyId: string; key: string } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.policy_retired',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentPolicy',
        targetId: p.policyId,
        correlationId: p.correlationId,
      },
      { newValue: { key: p.key } },
    ),

  /** A subject (or actor-on-behalf) accepted (the actor → ConsentRecord). */
  accepted: (
    p: {
      actor: ConsentActor;
      recordId: string;
      policyId: string;
      version: number;
      subjectKey: string;
      meetingId: string | null;
      onBehalfBasis: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.accepted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentRecord',
        targetId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          policyId: p.policyId,
          version: p.version,
          subjectKey: p.subjectKey,
          meetingId: p.meetingId,
          onBehalfBasis: p.onBehalfBasis,
        },
      },
    ),

  /** A subject declined (held in lobby) (the actor → ConsentRecord). */
  declined: (
    p: {
      actor: ConsentActor;
      recordId: string;
      policyId: string;
      version: number;
      subjectKey: string;
      meetingId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.declined',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentRecord',
        targetId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          policyId: p.policyId,
          version: p.version,
          subjectKey: p.subjectKey,
          meetingId: p.meetingId,
        },
      },
    ),

  /** A subject (or Admin on a verified request) withdrew (the actor → ConsentRecord). */
  withdrawn: (
    p: {
      actor: ConsentActor;
      recordId: string;
      policyId: string;
      version: number;
      subjectKey: string;
      onBehalfBasis: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.withdrawn',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentRecord',
        targetId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          policyId: p.policyId,
          version: p.version,
          subjectKey: p.subjectKey,
          onBehalfBasis: p.onBehalfBasis,
        },
      },
    ),

  /** The join gate denied a media credential (default-deny) (the subject → Meeting). */
  joinDenied: (
    p: {
      actor: ConsentActor;
      meetingId: string;
      subjectKey: string;
      requiredPolicyVersionIds: string[];
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.join_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          requiredPolicyVersionIds: p.requiredPolicyVersionIds,
          reason: p.reason,
        },
      },
    ),

  /** A data-principal erasure request was recorded + routed (the Admin → ConsentRecord). */
  erasureRequested: (
    p: {
      actor: ConsentActor;
      requestId: string;
      subjectKey: string;
      routedTo: string;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.erasure_requested',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ConsentRecord',
        targetId: p.requestId,
        correlationId: p.correlationId,
      },
      { newValue: { subjectKey: p.subjectKey, routedTo: p.routedTo } },
    ),

  // --- Feature 023 — verifiable parental consent + age-gating (DPDP s.9). -------------------
  // PII-FREE: ageBand / isMinor / status / method / version / subjectKey only — NEVER a DOB,
  // a name, the acknowledgment text, or any free-form PII.

  /** An org declared a subject's age band (Admin → SubjectAgeProfile). Facts only — NO DOB. */
  minorFlagged: (
    p: {
      actor: ConsentActor;
      profileId: string;
      subjectKey: string;
      ageBand: string;
      isMinor: boolean;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.minor_flagged',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'SubjectAgeProfile',
        targetId: p.profileId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          ageBand: p.ageBand,
          isMinor: p.isMinor,
        },
      },
    ),

  /** A guardian ceremony was started (PENDING) (Admin → GuardianConsentVerification). */
  guardianVerificationStarted: (
    p: {
      actor: ConsentActor;
      verificationId: string;
      subjectKey: string;
      policyId: string;
      version: number;
      relationship: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.guardian_verification_started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'GuardianConsentVerification',
        targetId: p.verificationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          policyId: p.policyId,
          version: p.version,
          relationship: p.relationship,
        },
      },
    ),

  /** A guardian ceremony was verified (PENDING → VERIFIED) (Admin → GuardianConsentVerification). */
  guardianVerified: (
    p: {
      actor: ConsentActor;
      verificationId: string;
      subjectKey: string;
      policyId: string;
      version: number;
      method: string | null;
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.guardian_verified',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'GuardianConsentVerification',
        targetId: p.verificationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          policyId: p.policyId,
          version: p.version,
          method: p.method,
        },
      },
    ),

  /** A declared minor was blocked at the join gate for want of a verified guardian (subject → Meeting). */
  minorConsentBlocked: (
    p: {
      actor: ConsentActor;
      meetingId: string;
      subjectKey: string;
      blockedPolicyVersionIds: string[];
    } & Ctx,
  ): AuditEventInput =>
    consentEvent(
      'consent.minor_consent_blocked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          blockedPolicyVersionIds: p.blockedPolicyVersionIds,
          reason: 'GUARDIAN_REQUIRED',
        },
      },
    ),
} as const;

export type ConsentEventConstructors = typeof ConsentEvents;
