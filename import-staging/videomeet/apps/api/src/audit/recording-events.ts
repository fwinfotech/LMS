import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * T014 — typed recording audit-event constructors (feature 008, US1–US7 /
 * data-model.md RecordingLifecycleEventType + RecordingAccessEventType /
 * contracts/errors.md "Audit linkage"). Mirrors chat-events.ts / media-events.ts:
 * parameter shapes structurally EXCLUDE tokens/secrets, store NO media content,
 * and NO signed-URL / storage credential (only ids, capability, stopReason,
 * contentHash, policy label, before/after — FR-018/FR-026). Every event flows
 * through the existing AuditRecorder port (the recorded Article XIV exception
 * inherited from 001).
 *
 * The session is the target for start-level actions; a recording is the target for
 * stop/finalize/failed/access/integrity/retention/legal-hold actions and the
 * denial of a stop/access; the session is the target for a denied start (no
 * recording yet exists).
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

function recordingEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: MediaActor;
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

export const RecordingEvents = {
  /** Recording began (host → session). recordingId + segmentSequence in newValue. */
  started: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      recordingId: string;
      segmentSequence: number;
    } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { recordingId: p.recordingId, segmentSequence: p.segmentSequence } },
    ),

  /** Recording stopped (host OR SYSTEM → recording). stopReason in newValue. */
  stopped: (
    p: { actor: MediaActor; recordingId: string; stopReason: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.stopped',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { stopReason: p.stopReason } },
    ),

  /** Media stored + contentHash computed (host/SYSTEM → recording). The 009 chain protects this hash. */
  finalized: (
    p: {
      actor: MediaActor;
      recordingId: string;
      contentHash: string;
      sizeBytes: number;
      durationMs: number;
    } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.finalized',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          contentHash: p.contentHash,
          sizeBytes: p.sizeBytes,
          durationMs: p.durationMs,
        },
      },
    ),

  /** An egress/finalize failure (host/SYSTEM → recording) — never a silent success. reason in newValue. */
  failed: (
    p: { actor: MediaActor; recordingId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.failed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** The consent-gate outcome at start (host → session). ALLOWED|BLOCKED|HOLD in newValue. */
  consentDecision: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      outcome: 'ALLOWED' | 'BLOCKED' | 'HOLD';
    } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.consent_decision',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { outcome: p.outcome } },
    ),

  /** A non-permitted start was blocked (default-deny; participant/guest → session). reason in newValue. */
  startDenied: (
    p: { actor: MediaActor; mediaSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.start_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'start' } },
    ),

  /** A non-permitted stop was blocked (default-deny; participant/guest → recording). reason in newValue. */
  stopDenied: (
    p: { actor: MediaActor; recordingId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.stop_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'stop' } },
    ),

  /** A signed access URL was issued (caller → recording). capability in newValue. */
  accessUrlIssued: (
    p: { actor: MediaActor; recordingId: string; capability: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.access_url_issued',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { capability: p.capability } },
    ),

  /** A URL was used to view/stream (caller → recording). */
  viewed: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.viewed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { capability: 'VIEW' } },
    ),

  /** A URL was used to download (caller → recording). */
  downloaded: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.downloaded',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { capability: 'DOWNLOAD' } },
    ),

  /** A non-permitted/expired/forged/cross access was blocked (caller → recording). reason in newValue. */
  accessDenied: (
    p: { actor: MediaActor; recordingId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.access_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** A re-hash matched the contentHash (actor/SYSTEM → recording). */
  integrityVerified: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.integrity_verified',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { integrityOk: true } },
    ),

  /** A re-hash did NOT match — tamper/corruption detected (actor/SYSTEM → recording). */
  integrityMismatch: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.integrity_mismatch',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { integrityOk: false, integrityMismatch: true } },
    ),

  /** The scheduled sweep deleted the media (SYSTEM → recording). policy applied in newValue. */
  retentionDeleted: (
    p: { recordingId: string; retentionPolicyApplied: string | null } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.retention_deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          deletionReason: 'RETENTION_EXPIRY',
          retentionPolicyApplied: p.retentionPolicyApplied,
        },
      },
    ),

  /** A legal hold was placed (actor/SYSTEM → recording, honored from the 014 seam). */
  legalHoldApplied: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.legal_hold_applied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { legalHold: true } },
    ),

  /** A due deletion was suppressed by a legal hold (SYSTEM → recording). */
  legalHoldSuppressed: (
    p: { recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.legal_hold_suppressed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'legal_hold' } },
    ),

  /** A legal hold was lifted (actor/SYSTEM → recording; eligible again). */
  legalHoldLifted: (
    p: { actor: MediaActor; recordingId: string } & Ctx,
  ): AuditEventInput =>
    recordingEvent(
      'recording.legal_hold_lifted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      { newValue: { legalHold: false } },
    ),
} as const;

export type RecordingEventConstructors = typeof RecordingEvents;
