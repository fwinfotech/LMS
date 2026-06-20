import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * Feature 033 — typed AI-transcription audit-event constructors (US1–US5 / spec
 * FR-001..FR-008). Mirrors recording-events.ts / crisis-events.ts: the parameter shapes
 * structurally EXCLUDE tokens/secrets and store NO transcript or summary text — only
 * ids / outcome / a sha256 contentHash / a PII-free reason code (FR-008/SC). Every event
 * flows through the existing AuditRecorder port (the recorded Article XIV exception
 * inherited from 001) and is hash-chained by 009.
 *
 * The transcription SESSION is the target for every action (start/finalize/fail/block/
 * access/retention); the SUMMARY contentHash rides summaryGenerated. NEVER pass the
 * transcript/summary bytes — these builders take only the contentHash over the plaintext.
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: MediaActor,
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

function transcriptionEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: MediaActor;
    transcriptionSessionId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: 'AiTranscriptionSession',
    targetId: p.transcriptionSessionId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const TranscriptionEvents = {
  /** The AI-consent gate outcome at start (host → session). ALLOWED|BLOCKED in newValue. */
  consentDecision: (
    p: {
      actor: MediaActor;
      transcriptionSessionId: string;
      outcome: 'ALLOWED' | 'BLOCKED';
    } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.consent_decision',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { outcome: p.outcome } },
    ),

  /** Transcription began after the gate passed (host → session). */
  started: (
    p: {
      actor: MediaActor;
      transcriptionSessionId: string;
      mediaSessionId: string;
    } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { mediaSessionId: p.mediaSessionId } },
    ),

  /** The encrypted transcript blob was stored + contentHash computed (the 009 chain protects this hash). */
  finalized: (
    p: {
      actor: MediaActor;
      transcriptionSessionId: string;
      contentHash: string;
    } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.finalized',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { contentHash: p.contentHash } },
    ),

  /** An ASR/finalize failure (host/SYSTEM → session) — never a silent success. reason in newValue. */
  failed: (
    p: { actor: MediaActor; transcriptionSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.failed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** A start was blocked for want of AI consent (default-deny / AI-opt-in; host → session). */
  blockedNoConsent: (
    p: { actor: MediaActor; transcriptionSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.blocked_no_consent',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, outcome: 'BLOCKED' } },
    ),

  /** A GENERIC/SOAP summary was produced (host → session). summaryType + summary contentHash in newValue. */
  summaryGenerated: (
    p: {
      actor: MediaActor;
      transcriptionSessionId: string;
      summaryId: string;
      summaryType: 'GENERIC' | 'SOAP_NOTE';
      contentHash: string;
    } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.summary_generated',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          summaryId: p.summaryId,
          summaryType: p.summaryType,
          contentHash: p.contentHash,
        },
      },
    ),

  /** An admin/auditor read the stored transcript or summary (caller → session). capability in newValue. */
  transcriptAccessed: (
    p: {
      actor: MediaActor;
      transcriptionSessionId: string;
      capability: 'TRANSCRIPT' | 'SUMMARY';
    } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.transcript_accessed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { capability: p.capability } },
    ),

  /** A non-permitted/cross-org access was blocked (default-deny; caller → session). reason in newValue. */
  accessDenied: (
    p: { actor: MediaActor; transcriptionSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.access_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** The scheduled sweep deleted the transcript/summary media (SYSTEM → session). */
  retentionDeleted: (
    p: { transcriptionSessionId: string } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.retention_deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { deletionReason: 'RETENTION_EXPIRY' } },
    ),

  /** A due deletion was suppressed by a legal hold (SYSTEM → session). */
  legalHoldSuppressed: (
    p: { transcriptionSessionId: string } & Ctx,
  ): AuditEventInput =>
    transcriptionEvent(
      'transcription.legal_hold_suppressed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        transcriptionSessionId: p.transcriptionSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'legal_hold' } },
    ),
} as const;

export type TranscriptionEventConstructors = typeof TranscriptionEvents;
