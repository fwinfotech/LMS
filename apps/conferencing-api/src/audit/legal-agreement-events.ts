import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 026 — typed legal-agreement audit-event constructors (spec FR-010/SC-006).
 * Mirrors consent-events.ts: the parameter shapes structurally EXCLUDE the agreement
 * body / the signatory's name + title / any private content — only ids, key, type, and
 * version are carried. The signer name/title is PII captured on the immutable acceptance
 * record but is NEVER copied into an audit payload (the consent acknowledgment-text
 * precedent). Every event flows through the existing AuditRecorder port (the live 009
 * hash-chained store).
 *
 * Targets: a `LegalAgreement` for agreement_published / version_published /
 * agreement_retired; a `LegalAgreementAcceptance` for accepted.
 */

/** A legal-agreement actor — the resolved Owner/Admin that acted. */
export interface LegalAgreementActor {
  actorType: 'ACCOUNT';
  actorAccountId: string;
}

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function legalEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: LegalAgreementActor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actor.actorAccountId,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const LegalAgreementEvents = {
  /** A new logical agreement was authored (Admin → LegalAgreement). Facts only. */
  agreementPublished: (
    p: {
      actor: LegalAgreementActor;
      agreementId: string;
      key: string;
      agreementType: string;
    } & Ctx,
  ): AuditEventInput =>
    legalEvent(
      'legal.agreement_published',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LegalAgreement',
        targetId: p.agreementId,
        correlationId: p.correlationId,
      },
      { newValue: { key: p.key, agreementType: p.agreementType } },
    ),

  /** A new version became published / superseded the prior (Admin → LegalAgreement). */
  versionPublished: (
    p: {
      actor: LegalAgreementActor;
      agreementId: string;
      key: string;
      agreementType: string;
      version: number;
      effectiveFrom: string;
    } & Ctx,
  ): AuditEventInput =>
    legalEvent(
      'legal.version_published',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LegalAgreement',
        targetId: p.agreementId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          key: p.key,
          agreementType: p.agreementType,
          version: p.version,
          effectiveFrom: p.effectiveFrom,
        },
      },
    ),

  /** An agreement was retired (Admin → LegalAgreement). */
  agreementRetired: (
    p: {
      actor: LegalAgreementActor;
      agreementId: string;
      key: string;
      agreementType: string;
    } & Ctx,
  ): AuditEventInput =>
    legalEvent(
      'legal.agreement_retired',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LegalAgreement',
        targetId: p.agreementId,
        correlationId: p.correlationId,
      },
      { newValue: { key: p.key, agreementType: p.agreementType } },
    ),

  /**
   * The org accepted an exact agreement version (Admin → LegalAgreementAcceptance).
   * PII-FREE: the agreement id/key/type + the pinned version only — NEVER the
   * signer's name/title or the agreement body.
   */
  accepted: (
    p: {
      actor: LegalAgreementActor;
      acceptanceId: string;
      agreementId: string;
      key: string;
      agreementType: string;
      version: number;
    } & Ctx,
  ): AuditEventInput =>
    legalEvent(
      'legal.accepted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LegalAgreementAcceptance',
        targetId: p.acceptanceId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          agreementId: p.agreementId,
          key: p.key,
          agreementType: p.agreementType,
          version: p.version,
        },
      },
    ),
} as const;

export type LegalAgreementEventConstructors = typeof LegalAgreementEvents;
