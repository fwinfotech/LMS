import type { AuditEventInput } from '@repo/shared';

/**
 * Feature 035 — typed clinical-documentation audit-event constructors (spec INV-4/FR-006).
 * Mirrors crisis-events.ts / transcription-events.ts: the parameter shapes structurally
 * EXCLUDE the PII the FORBIDDEN_KEY scrub does NOT catch — the clinical free-text body
 * (S/O/A/P narrative, treatment-plan text), the raw screening answers, and a patient name.
 * Only ids / subjectKey / recordType / a sha256 contentHash / a PII-free structuredScore
 * (totalScore + severityBand) / validated ICD-10 codes / a PII-free reason code are carried
 * (SC). Every event flows through the existing AuditRecorder port (the live 009 hash-chained
 * store).
 *
 * targetType is 'ClinicalRecord' for every action (the record is the durable target); the
 * versionId / contentHash / structuredScore / icd10Codes ride newValue when present. NEVER
 * pass the body bytes, the raw answers, or any name — these builders take only the derived,
 * PII-free facts.
 */

/** A clinical actor — the resolved identity that acted, or SYSTEM (the retention sweep). */
export type ClinicalActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: ClinicalActor,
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

function clinicalEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: ClinicalActor;
    recordId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: 'ClinicalRecord',
    targetId: p.recordId,
    correlationId: p.correlationId,
    ...extra,
  };
}

/** A PII-free structured-score shape carried on screening_scored / record_created. */
export interface ClinicalStructuredScoreFacts {
  readonly instrumentId: string;
  readonly totalScore: number;
  readonly severityBand: string;
}

export const ClinicalEvents = {
  /**
   * A clinical record + its v1 was created (INV-1). PII-FREE: subjectKey + recordType +
   * versionId + contentHash only — NEVER the body / answers / name.
   */
  recordCreated: (
    p: {
      actor: ClinicalActor;
      recordId: string;
      versionId: string;
      subjectKey: string;
      recordType: string;
      contentHash: string;
    } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.record_created',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          subjectKey: p.subjectKey,
          recordType: p.recordType,
          contentHash: p.contentHash,
        },
      },
    ),

  /**
   * A new version was APPENDED (the chain advanced; the original is retained, INV-1). PII-FREE:
   * the new versionId + versionSequence + the superseded versionId + a PII-free amendmentReason
   * + the new contentHash only — NEVER the body / answers / name.
   */
  recordAmended: (
    p: {
      actor: ClinicalActor;
      recordId: string;
      versionId: string;
      versionSequence: number;
      supersedesVersionId: string;
      contentHash: string;
      amendmentReason?: string;
    } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.record_amended',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          versionSequence: p.versionSequence,
          supersedesVersionId: p.supersedesVersionId,
          contentHash: p.contentHash,
          ...(p.amendmentReason !== undefined
            ? { amendmentReason: p.amendmentReason }
            : {}),
        },
      },
    ),

  /**
   * An authorized actor read the DECRYPTED body (access ALWAYS has evidentiary value,
   * default-deny + audited, INV-2/INV-4). PII-FREE: the versionId + contentHash + the
   * capability basis only — NEVER the decrypted body.
   */
  recordAccessed: (
    p: {
      actor: ClinicalActor;
      recordId: string;
      versionId: string;
      contentHash: string;
      basis: 'AUTHOR' | 'CONSENT_MANAGE';
    } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.record_accessed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          contentHash: p.contentHash,
          basis: p.basis,
        },
      },
    ),

  /**
   * A body read was REFUSED (default-deny: a non-author without consent:manage, or a cross-org
   * record, INV-2/INV-3). PII-FREE: the reason code only — NEVER the body.
   */
  accessDenied: (
    p: { actor: ClinicalActor; recordId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.access_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, outcome: 'DENIED' } },
    ),

  /**
   * A SCREENING instrument was scored server-side (FR-001). PII-FREE: the instrumentId +
   * totalScore + severityBand only — NEVER the raw answers (those live encrypted in the body).
   */
  screeningScored: (
    p: {
      actor: ClinicalActor;
      recordId: string;
      versionId: string;
      score: ClinicalStructuredScoreFacts;
    } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.screening_scored',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          instrumentId: p.score.instrumentId,
          totalScore: p.score.totalScore,
          severityBand: p.score.severityBand,
        },
      },
    ),

  /**
   * Validated ICD-10 codes were attached to the current version (FR-007). PII-FREE: the
   * versionId + the validated codes only (a diagnosis name is not a patient id).
   */
  diagnosisCoded: (
    p: {
      actor: ClinicalActor;
      recordId: string;
      versionId: string;
      icd10Codes: readonly string[];
    } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.diagnosis_coded',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          icd10Codes: [...p.icd10Codes],
        },
      },
    ),

  /**
   * The scheduled sweep deleted a version blob (SYSTEM → record). PII-FREE: the contentHash
   * SURVIVES (it rides newValue) while the body bytes are gone (FR-009/INV-5).
   */
  retentionDeleted: (
    p: { recordId: string; versionId: string; contentHash: string } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.retention_deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          versionId: p.versionId,
          contentHash: p.contentHash,
          deletionReason: 'RETENTION_EXPIRY',
        },
      },
    ),

  /** A due deletion was suppressed by a legal hold (SYSTEM → record). */
  legalHoldSuppressed: (
    p: { recordId: string } & Ctx,
  ): AuditEventInput =>
    clinicalEvent(
      'clinical.legal_hold_suppressed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        recordId: p.recordId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'legal_hold' } },
    ),
} as const;

export type ClinicalEventConstructors = typeof ClinicalEvents;
