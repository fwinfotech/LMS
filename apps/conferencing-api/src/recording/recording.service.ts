import { createHash } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient, VmRecording } from '@repo/database';
import { Prisma } from '@repo/database';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { RecordingEvents } from '../audit/recording-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { MEDIA_SERVER_PORT, type MediaServerPort } from '../media/media-server.port.js';
import { SESSION_REALTIME_PORT, type SessionRealtimePort } from '../media/session-realtime.port.js';
import { CONSENT_GATE_PORT, type ConsentGatePort } from './consent-gate.port.js';
import type { RecordingDto, RecordingStateDto } from './dto/recording.dto.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from './object-storage.port.js';
import { toRecordingDto, toRecordingStateDelta, toRecordingStateDto } from './recording.mappers.js';
import {
  RECORDING_NOTIFICATION_PORT,
  type RecordingNotificationPort,
} from './recording-notification.port.js';
import {
  computeRecordingRetentionDueAt,
  RECORDING_RETENTION_POLICY_PORT,
  type RecordingRetentionPolicyPort,
} from './recording-retention-policy.port.js';
import {
  RECORDING_TEMPLATE_POLICY_PORT,
  type RecordingTemplatePolicyPort,
} from './recording-template-policy.port.js';
import { REQUIRED_STEP_GATE_PORT, type RequiredStepGatePort } from './required-step-gate.port.js';

/** A verified recording principal resolved from a guest_session/meeting_host token. */
export interface RecordingPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  claimedDisplayName: string;
  isHostToken: boolean;
  auditActor: MediaActor;
}

/**
 * T028/T033/T049/T060 — the recording start/stop lifecycle service (US1/US2/US5/
 * resilience). Owns the PUBLIC recording control path: verifies the 002
 * `guest_session`/`meeting_host` token IN-HANDLER and scopes every query by the
 * token's `org` claim via the RAW PrismaClient (never TenantPrismaService — the 004
 * split). Start authorizes the host at the control plane (default-deny), consults
 * the ConsentGatePort, starts egress via the extended MediaServerPort, sets
 * MediaSession.recordingActive=true + the guarded activeRecordingId pointer, and
 * broadcasts the recording indicator to ALL participants — all in the SAME
 * committed transition (no silent capture by construction). Stop finalizes the
 * media (object-store put + sha256 contentHash), clears the indicator, computes
 * retentionDueAt, and records the lifecycle. Every trust-relevant action emits
 * through the AuditRecorder + an append-only RecordingLifecycleEvent row.
 */
@Injectable()
export class RecordingService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(MEDIA_SERVER_PORT) private readonly media: MediaServerPort,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    @Inject(CONSENT_GATE_PORT) private readonly consentGate: ConsentGatePort,
    @Inject(RECORDING_TEMPLATE_POLICY_PORT)
    private readonly templatePolicy: RecordingTemplatePolicyPort,
    @Inject(RECORDING_RETENTION_POLICY_PORT)
    private readonly retentionPolicy: RecordingRetentionPolicyPort,
    @Inject(REQUIRED_STEP_GATE_PORT)
    private readonly requiredStepGate: RequiredStepGatePort,
    @Inject(RECORDING_NOTIFICATION_PORT)
    private readonly recordingNotifications: RecordingNotificationPort,
  ) {}

  /**
   * Start recording (US1/US2/US7). requireHost (default-deny) → require a live
   * MediaSession → consult the consent gate (BLOCKED/HOLD → 403 CONSENT_NOT_SATISFIED,
   * no capture) → guarded compare-and-set on MediaSession.activeRecordingId
   * (already set → 409 RECORDING_ALREADY_ACTIVE) → create the Recording, start
   * egress, set recordingActive + broadcast the indicator in the same committed
   * transition → record recording.started + recording.consent_decision.
   */
  async start(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<RecordingDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);

    // The host is the only role permitted to record by default (FR-001/US7). A
    // non-host start is refused server-side + recorded (default-deny).
    await this.requireHostOrDeny(principal, session, 'start', null, input.correlationId);

    // Feature 011 gate: if the meeting's template requires CONSENT before recording,
    // an unsatisfied step blocks the start (409 REQUIRED_STEP_NOT_SATISFIED) + is
    // audited by 011 (the no-template path is a no-op via the safe-default adapter).
    await this.requiredStepGate.requireSatisfied({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      stepType: 'CONSENT',
      attemptedAction: 'recording.start',
      actor: principal.auditActor,
      correlationId: input.correlationId,
    });

    const template = await this.templatePolicy.policyFor(principal.meetingId);

    // Consent gate BEFORE the one-active CAS so a blocked start never touches the
    // pointer (US2). The gate's verdict is honored verbatim (FR-008).
    const consent = await this.consentGate.evaluateForStart({
      meetingId: principal.meetingId,
      hostIdentity: principal.resolvedIdentityKey,
      consentNoticeKey: template.consentNoticeKey,
    });
    await this.audit.record(
      RecordingEvents.consentDecision({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        outcome: consent.outcome,
        correlationId: input.correlationId,
      }),
    );
    if (consent.outcome !== 'ALLOWED') {
      await this.recordLifecycle(principal, session, {
        recordingId: null,
        eventType: 'CONSENT_GATE_DECISION',
        consentOutcome: consent.outcome,
        reason: 'consent_not_satisfied',
        correlationId: input.correlationId,
      });
      await this.audit.record(
        RecordingEvents.startDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          reason: 'consent_not_satisfied',
          correlationId: input.correlationId,
        }),
      );
      await this.recordLifecycle(principal, session, {
        recordingId: null,
        eventType: 'START_DENIED',
        reason: 'consent_not_satisfied',
        correlationId: input.correlationId,
      });
      throw consentNotSatisfied();
    }

    const segmentSequence = await this.prisma.vmRecording.count({
      where: { mediaSessionId: session.id },
    });

    // The Recording is created PENDING, then the guarded CAS claims the room's
    // active pointer — two concurrent starts converge to ONE active recording.
    const recording = await this.prisma.vmRecording.create({
      data: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        status: 'PENDING',
        startedByActorType: principal.auditActor.actorType,
        startedByAccountId: principal.accountId,
        startedByGuestId: principal.guestIdentityId,
        segmentSequence,
        appliedTemplateConfig: {
          recordByDefault: template.recordByDefault,
          playbackAudience: [...template.playbackAudience],
          retentionDefaultDays: template.retentionDefaultDays,
          consentNoticeKey: template.consentNoticeKey,
          vertical: template.vertical,
        },
        correlationId: input.correlationId,
      },
    });

    const claimed = await this.prisma.mediaSession.updateMany({
      where: { id: session.id, activeRecordingId: null, endedAt: null },
      data: { activeRecordingId: recording.id },
    });
    if (claimed.count !== 1) {
      // Another start won the race — this PENDING row never became active.
      await this.prisma.vmRecording.delete({ where: { id: recording.id } });
      throw recordingAlreadyActive();
    }

    // Start egress, stamp the handle, flip recordingActive + broadcast the
    // indicator — the SAME committed transition (no silent capture, FR-002).
    let egressHandle: string;
    try {
      const egress = await this.media.startEgress({
        roomName: session.roomName,
        recordingId: recording.id,
        organizationId: principal.organizationId,
      });
      egressHandle = egress.egressHandle;
      if (typeof egressHandle !== 'string' || egressHandle.length === 0) {
        throw new Error('egress returned no handle');
      }
    } catch {
      // Egress could not start → FAILED (never a silent success). Release the
      // pointer + indicator stays false; record the failure.
      await this.prisma.$transaction([
        this.prisma.vmRecording.update({
          where: { id: recording.id },
          data: { status: 'FAILED', stopReason: 'EGRESS_FAILED', stoppedAt: new Date() },
        }),
        this.prisma.mediaSession.updateMany({
          where: { id: session.id, activeRecordingId: recording.id },
          data: { activeRecordingId: null, recordingActive: false },
        }),
      ]);
      await this.audit.record(
        RecordingEvents.failed({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          recordingId: recording.id,
          reason: 'egress_start_failed',
          correlationId: input.correlationId,
        }),
      );
      await this.recordLifecycle(principal, session, {
        recordingId: recording.id,
        eventType: 'FAILED',
        stopReason: 'EGRESS_FAILED',
        correlationId: input.correlationId,
      });
      throw egressStartFailed();
    }

    const active = await this.prisma.vmRecording.update({
      where: { id: recording.id },
      data: { status: 'ACTIVE', egressHandle },
    });
    await this.prisma.mediaSession.update({
      where: { id: session.id },
      data: { recordingActive: true },
    });

    // Broadcast the indicator to the WHOLE room (start = indicator on).
    const updatedSession = { ...session, recordingActive: true, activeRecordingId: recording.id };
    this.broadcastIndicator(principal.meetingId, updatedSession, template.consentNoticeKey);

    await this.audit.record(
      RecordingEvents.started({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        recordingId: recording.id,
        segmentSequence,
        correlationId: input.correlationId,
      }),
    );
    // The consent-gate decision is part of the custody trail of THIS recording
    // (recorded now that the recordingId exists; the ALLOWED outcome on start).
    await this.recordLifecycle(principal, session, {
      recordingId: recording.id,
      eventType: 'CONSENT_GATE_DECISION',
      consentOutcome: consent.outcome,
      correlationId: input.correlationId,
    });
    await this.recordLifecycle(principal, session, {
      recordingId: recording.id,
      eventType: 'STARTED',
      newValue: { segmentSequence },
      correlationId: input.correlationId,
    });

    // Feature 016: fire the recording-started delivery intent AFTER the committed
    // start transition. The recording lifecycle is untouched; delivery is its own
    // concern (dedupe-keyed per recording start → a re-fired start does not double-send).
    await this.recordingNotifications.recordingStarted({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      recordingId: recording.id,
      mediaSessionId: session.id,
      correlationId: input.correlationId,
    });

    return toRecordingDto(active, principal.claimedDisplayName);
  }

  /**
   * Stop recording (US1/US7). requireHost → resolve the ACTIVE recording (none →
   * 409 RECORDING_NOT_ACTIVE; an already-FINALIZED duplicate stop is an idempotent
   * no-op returning current state) → stopEgress + put + sha256 contentHash → set
   * FINALIZED + storage ref + retentionDueAt → clear recordingActive + broadcast
   * the indicator-clear in the same committed transition → record stopped+finalized.
   */
  async stop(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<RecordingDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);

    await this.requireHostOrDeny(principal, session, 'stop', null, input.correlationId);

    const active = await this.prisma.vmRecording.findFirst({
      where: { mediaSessionId: session.id, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
    });
    if (active === null) {
      // A duplicate stop on an already-FINALIZED recording is an idempotent no-op
      // returning the most-recent recording's current state.
      const last = await this.prisma.vmRecording.findFirst({
        where: { mediaSessionId: session.id },
        orderBy: { startedAt: 'desc' },
      });
      if (last !== null && last.status !== 'PENDING') {
        return toRecordingDto(last, principal.claimedDisplayName);
      }
      throw recordingNotActive();
    }

    const finalized = await this.finalizeRecording(active, session, {
      actor: principal.auditActor,
      stopReason: 'HOST_STOPPED',
      stoppedByAccountId: principal.accountId,
      stoppedByGuestId: principal.guestIdentityId,
      meetingId: principal.meetingId,
      organizationId: principal.organizationId,
      correlationId: input.correlationId,
    });

    return toRecordingDto(finalized, principal.claimedDisplayName);
  }

  /** Read the room-level recording state (drives the indicator on join, FR-003). No audit. */
  async getState(input: { sessionToken: string; meetingId: string }): Promise<RecordingStateDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireAdmitted(principal);
    const session = await this.findSession(principal);
    const template = await this.templatePolicy.policyFor(principal.meetingId);
    // The niche-aware consent notice is surfaced so the client can show the
    // recording-consent prompt before/at start (FR-007/US2); it is the room-level
    // truth, not gated on the current recording state.
    return toRecordingStateDto(session, template.consentNoticeKey);
  }

  /**
   * T060 — the server-authoritative resolve on session-end / host-disconnect.
   * Finalize/stop the ACTIVE recording for a session the SAME way the host stop
   * does (egress stop + put + contentHash + FINALIZED, or FAILED on an egress
   * failure), clear the indicator, record the stop reason. Server-authoritative —
   * not dependent on the host's client (FR-005/SC-013). Idempotent (no ACTIVE
   * recording → no-op). Also backfills retentionDueAt for any FINALIZED recording
   * of the (now-ended) session whose retentionDueAt is still null (T049).
   */
  async resolveOnSessionEnd(input: {
    mediaSessionId: string;
    reason: 'HOST_DISCONNECT' | 'SESSION_ENDED';
  }): Promise<void> {
    const session = await this.prisma.mediaSession.findUnique({
      where: { id: input.mediaSessionId },
    });
    if (session === null) return;

    const active = await this.prisma.vmRecording.findFirst({
      where: { mediaSessionId: session.id, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
    });
    if (active !== null) {
      await this.finalizeRecording(active, session, {
        actor: { actorType: 'SYSTEM' },
        stopReason: input.reason,
        stoppedByAccountId: null,
        stoppedByGuestId: null,
        meetingId: session.meetingId,
        organizationId: session.organizationId,
        correlationId: correlationId(),
      });
    }

    // Backfill retentionDueAt for FINALIZED recordings now that the meeting ended.
    await this.backfillRetention(session);
  }

  // --- shared finalize primitive ----------------------------------------------

  /**
   * The shared finalize/stop primitive (host stop + the disconnect/session-end
   * resolve both call this): stopEgress → put the bytes (encrypted at rest) →
   * sha256 the PLAINTEXT bytes → FINALIZED + storage ref + retentionDueAt → clear
   * recordingActive/activeRecordingId + broadcast the indicator-clear in the same
   * committed transition → record stopped+finalized. An egress/put/hash failure →
   * FAILED (never a silent success) + recording.failed.
   */
  private async finalizeRecording(
    recording: VmRecording,
    session: MediaSession,
    ctx: {
      actor: MediaActor;
      stopReason: 'HOST_STOPPED' | 'HOST_DISCONNECT' | 'SESSION_ENDED' | 'SYSTEM';
      stoppedByAccountId: string | null;
      stoppedByGuestId: string | null;
      meetingId: string;
      organizationId: string;
      correlationId: string;
    },
  ): Promise<VmRecording> {
    let storageBackend: string;
    let storageKey: string;
    let sizeBytes: number;
    let durationMs: number;
    let contentHash: string;
    try {
      const egress = await this.media.stopEgress({
        egressHandle: recording.egressHandle ?? `egress_${recording.id}`,
      });
      if (egress.mediaBytes === null) {
        throw new Error('egress produced no media');
      }
      durationMs = egress.durationMs;
      storageKey = `org/${ctx.organizationId}/recording/${recording.id}/seg${recording.segmentSequence}`;
      // contentHash is computed over the PLAINTEXT bytes (the store encrypts at rest).
      contentHash = createHash('sha256').update(Buffer.from(egress.mediaBytes)).digest('hex');
      const put = await this.storage.put({ key: storageKey, bytes: egress.mediaBytes });
      storageBackend = put.backend;
      sizeBytes = put.sizeBytes;
    } catch {
      const failed = await this.prisma.$transaction(async (tx) => {
        const row = await tx.vmRecording.update({
          where: { id: recording.id },
          data: {
            status: 'FAILED',
            stopReason: 'EGRESS_FAILED',
            stoppedAt: new Date(),
            stoppedByActorType: ctx.actor.actorType,
            stoppedByAccountId: ctx.stoppedByAccountId,
            stoppedByGuestId: ctx.stoppedByGuestId,
            egressHandle: null,
          },
        });
        await tx.mediaSession.updateMany({
          where: { id: session.id, activeRecordingId: recording.id },
          data: { activeRecordingId: null, recordingActive: false },
        });
        return row;
      });
      this.broadcastIndicator(
        ctx.meetingId,
        { ...session, recordingActive: false, activeRecordingId: null },
        null,
      );
      await this.audit.record(
        RecordingEvents.failed({
          organizationId: ctx.organizationId,
          actor: ctx.actor,
          recordingId: recording.id,
          reason: 'egress_finalize_failed',
          correlationId: ctx.correlationId,
        }),
      );
      await this.recordLifecycleRaw({
        organizationId: ctx.organizationId,
        recordingId: recording.id,
        mediaSessionId: session.id,
        meetingId: ctx.meetingId,
        eventType: 'FAILED',
        actor: ctx.actor,
        stopReason: 'EGRESS_FAILED',
        correlationId: ctx.correlationId,
      });
      return failed;
    }

    // Compute retentionDueAt from the policy (null while the meeting is live),
    // threading the snapshot template's vertical + retention-days override.
    const { retentionDueAt, legalHold } = await this.resolveRetention(
      ctx.meetingId,
      session.endedAt,
      recording.appliedTemplateConfig,
    );

    const finalized = await this.prisma.$transaction(async (tx) => {
      const row = await tx.vmRecording.update({
        where: { id: recording.id },
        data: {
          status: 'FINALIZED',
          stoppedAt: new Date(),
          stoppedByActorType: ctx.actor.actorType,
          stoppedByAccountId: ctx.stoppedByAccountId,
          stoppedByGuestId: ctx.stoppedByGuestId,
          stopReason: ctx.stopReason,
          egressHandle: null,
          durationMs,
          storageBackend,
          storageKey,
          sizeBytes,
          contentHash,
          retentionPolicyApplied: 'default',
          retentionDueAt,
          legalHold,
        },
      });
      await tx.mediaSession.updateMany({
        where: { id: session.id, activeRecordingId: recording.id },
        data: { activeRecordingId: null, recordingActive: false },
      });
      return row;
    });

    // Indicator clears for ALL in the same committed transition.
    this.broadcastIndicator(
      ctx.meetingId,
      { ...session, recordingActive: false, activeRecordingId: null },
      null,
    );

    await this.audit.record(
      RecordingEvents.stopped({
        organizationId: ctx.organizationId,
        actor: ctx.actor,
        recordingId: recording.id,
        stopReason: ctx.stopReason,
        correlationId: ctx.correlationId,
      }),
    );
    await this.audit.record(
      RecordingEvents.finalized({
        organizationId: ctx.organizationId,
        actor: ctx.actor,
        recordingId: recording.id,
        contentHash,
        sizeBytes,
        durationMs,
        correlationId: ctx.correlationId,
      }),
    );
    await this.recordLifecycleRaw({
      organizationId: ctx.organizationId,
      recordingId: recording.id,
      mediaSessionId: session.id,
      meetingId: ctx.meetingId,
      eventType: 'STOPPED',
      actor: ctx.actor,
      stopReason: ctx.stopReason,
      correlationId: ctx.correlationId,
    });
    await this.recordLifecycleRaw({
      organizationId: ctx.organizationId,
      recordingId: recording.id,
      mediaSessionId: session.id,
      meetingId: ctx.meetingId,
      eventType: 'FINALIZED',
      actor: ctx.actor,
      contentHash,
      correlationId: ctx.correlationId,
    });

    return finalized;
  }

  /** Backfill retentionDueAt for FINALIZED recordings of a (now-ended) session. */
  private async backfillRetention(session: MediaSession): Promise<void> {
    if (session.endedAt === null) return;
    const pending = await this.prisma.vmRecording.findMany({
      where: { mediaSessionId: session.id, status: 'FINALIZED', retentionDueAt: null },
      select: { id: true, appliedTemplateConfig: true },
    });
    for (const rec of pending) {
      const { retentionDueAt } = await this.resolveRetention(
        session.meetingId,
        session.endedAt,
        rec.appliedTemplateConfig,
      );
      if (retentionDueAt === null) continue;
      await this.prisma.vmRecording.updateMany({
        where: { id: rec.id, status: 'FINALIZED', retentionDueAt: null },
        data: { retentionDueAt },
      });
    }
  }

  /**
   * Resolve the retention due time + legal hold for a recording, threading the
   * snapshot template's vertical (for the per-vertical default) and its explicit
   * retention-days override (when the template/011 supplies one) into the 014
   * RecordingRetentionPolicyPort. When the template names an explicit
   * retentionDefaultDays, that window applies directly; otherwise the policy port's
   * per-vertical default governs (FR-019/FR-027/SC-015).
   */
  private async resolveRetention(
    meetingId: string,
    meetingEndedAt: Date | null,
    appliedTemplateConfig: Prisma.JsonValue,
  ): Promise<{ retentionDueAt: Date | null; legalHold: boolean }> {
    const template = readTemplateConfig(appliedTemplateConfig);
    const policy = await this.retentionPolicy.policyFor({
      meetingId,
      meetingEndedAt,
      vertical: template.vertical,
    });
    // An explicit template retention window overrides the policy's default window.
    let retainUntil = policy.retainUntil;
    if (
      meetingEndedAt !== null &&
      template.retentionDefaultDays !== null &&
      template.retentionDefaultDays >= 0
    ) {
      retainUntil = new Date(
        meetingEndedAt.getTime() + template.retentionDefaultDays * 24 * 60 * 60 * 1000,
      );
    }
    return {
      retentionDueAt: computeRecordingRetentionDueAt({ meetingEndedAt, retainUntil }),
      legalHold: policy.legalHold,
    };
  }

  // --- indicator broadcast ----------------------------------------------------

  private broadcastIndicator(
    meetingId: string,
    session: Pick<MediaSession, 'recordingActive' | 'activeRecordingId'>,
    consentNoticeKey: string | null,
  ): void {
    this.realtime.recordingState(
      meetingId,
      toRecordingStateDelta(meetingId, session, consentNoticeKey, new Date()),
    );
  }

  // --- authorization ----------------------------------------------------------

  /**
   * The SINGLE record-authorization helper (start + stop reuse it). A non-host is
   * refused server-side + recorded recording.start_denied/stop_denied + the
   * START_DENIED/STOP_DENIED lifecycle event (awaited so the denial is durable
   * BEFORE the 403 is observable), then 403 RECORDING_NOT_PERMITTED (default-deny,
   * FR-001/US7). The right to record is NOT UI-only.
   */
  private async requireHostOrDeny(
    principal: RecordingPrincipal,
    session: MediaSession,
    action: 'start' | 'stop',
    recordingId: string | null,
    cid: string,
  ): Promise<void> {
    if (principal.isHostToken) return;
    await this.recordDenial(principal, session, action, recordingId, cid);
    throw recordingNotPermitted();
  }

  private async recordDenial(
    principal: RecordingPrincipal,
    session: MediaSession,
    action: 'start' | 'stop',
    recordingId: string | null,
    cid: string,
  ): Promise<void> {
    if (action === 'start') {
      await this.audit.record(
        RecordingEvents.startDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          mediaSessionId: session.id,
          reason: 'not_permitted',
          correlationId: cid,
        }),
      );
      await this.recordLifecycle(principal, session, {
        recordingId,
        eventType: 'START_DENIED',
        reason: 'not_permitted',
        correlationId: cid,
      });
      return;
    }
    await this.audit.record(
      RecordingEvents.stopDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        recordingId: recordingId ?? session.id,
        reason: 'not_permitted',
        correlationId: cid,
      }),
    );
    await this.recordLifecycle(principal, session, {
      recordingId,
      eventType: 'STOP_DENIED',
      reason: 'not_permitted',
      correlationId: cid,
    });
  }

  // --- lifecycle-event append -------------------------------------------------

  /** Append a RecordingLifecycleEvent for a principal-driven action (the 006 timeline pattern). */
  private async recordLifecycle(
    principal: RecordingPrincipal,
    session: MediaSession,
    input: {
      recordingId: string | null;
      eventType: string;
      contentHash?: string;
      stopReason?: string;
      consentOutcome?: string;
      reason?: string;
      previousValue?: Prisma.InputJsonValue;
      newValue?: Prisma.InputJsonValue;
      correlationId: string;
    },
  ): Promise<void> {
    await this.recordLifecycleRaw({
      organizationId: principal.organizationId,
      recordingId: input.recordingId,
      mediaSessionId: session.id,
      meetingId: principal.meetingId,
      eventType: input.eventType,
      actor: principal.auditActor,
      ...(input.contentHash !== undefined ? { contentHash: input.contentHash } : {}),
      ...(input.stopReason !== undefined ? { stopReason: input.stopReason } : {}),
      ...(input.consentOutcome !== undefined ? { consentOutcome: input.consentOutcome } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.previousValue !== undefined ? { previousValue: input.previousValue } : {}),
      ...(input.newValue !== undefined ? { newValue: input.newValue } : {}),
      correlationId: input.correlationId,
    });
  }

  /**
   * Write a RecordingLifecycleEvent row. When recordingId is null (a denial before
   * a recording exists) the row is SKIPPED — the AuditRecorder event is the
   * authoritative denial record; the lifecycle row requires a recordingId FK.
   */
  private async recordLifecycleRaw(input: {
    organizationId: string;
    recordingId: string | null;
    mediaSessionId: string;
    meetingId: string;
    eventType: string;
    actor: MediaActor;
    contentHash?: string;
    stopReason?: string;
    consentOutcome?: string;
    reason?: string;
    previousValue?: Prisma.InputJsonValue;
    newValue?: Prisma.InputJsonValue;
    correlationId: string;
  }): Promise<void> {
    if (input.recordingId === null) return;
    await this.prisma.recordingLifecycleEvent.create({
      data: {
        organizationId: input.organizationId,
        recordingId: input.recordingId,
        mediaSessionId: input.mediaSessionId,
        meetingId: input.meetingId,
        eventType: input.eventType as never,
        actorType: input.actor.actorType,
        actorAccountId: input.actor.actorType === 'ACCOUNT' ? input.actor.actorAccountId : null,
        actorGuestId: input.actor.actorType === 'GUEST' ? input.actor.actorGuestId : null,
        ...(input.contentHash !== undefined ? { contentHash: input.contentHash } : {}),
        ...(input.stopReason !== undefined ? { stopReason: input.stopReason } : {}),
        ...(input.consentOutcome !== undefined ? { consentOutcome: input.consentOutcome } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.previousValue !== undefined ? { previousValue: input.previousValue } : {}),
        ...(input.newValue !== undefined ? { newValue: input.newValue } : {}),
        correlationId: input.correlationId,
      },
    });
  }

  // --- principal + session resolution (the 006 token-in-handler pattern) -------

  /** Resolve a `guest_session` or `meeting_host` token to a recording principal. */
  async resolvePrincipal(token: string): Promise<RecordingPrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw invalidToken();
      }
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      return {
        organizationId: guest.org,
        meetingId,
        occurrenceId: occurrenceRefOrNull(guest.meetingRef, meetingId),
        resolvedIdentityKey: `guest:${identity.id}`,
        accountId: null,
        guestIdentityId: identity.id,
        claimedDisplayName: identity.displayName,
        isHostToken: false,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      const account = await this.prisma.vmAccount.findUnique({
        where: { id: meeting.hostAccountId },
      });
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        guestIdentityId: null,
        claimedDisplayName: account?.displayName ?? 'Host',
        isHostToken: true,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  /** The most-recent MediaSession for the principal's meeting (occurrence-scoped if set). */
  async findSession(principal: RecordingPrincipal): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  /** Require a LIVE MediaSession (else 409 — the room is not active). */
  async requireLiveSession(principal: RecordingPrincipal): Promise<MediaSession> {
    await this.requireMeeting(principal);
    const session = await this.findSession(principal);
    if (session === null || session.endedAt !== null) {
      throw mediaSessionNotActive();
    }
    return session;
  }

  /** The meeting must exist + not be terminal (409 MEETING_ENDED/CANCELLED). */
  async requireMeeting(principal: RecordingPrincipal): Promise<void> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    if (meeting.status === 'CANCELLED') throw meetingCancelled();
    if (meeting.status === 'ENDED') throw meetingEnded();
  }

  /**
   * Require an admitted presence for the recording-state read (a participant must
   * have an admitted LobbyArrival / roster presence for the meeting). The host
   * token is always admitted. Else 403 NOT_ADMITTED.
   */
  async requireAdmitted(principal: RecordingPrincipal): Promise<void> {
    await this.requireMeeting(principal);
    if (principal.isHostToken) return;
    const session = await this.findSession(principal);
    if (session !== null) {
      const presence = await this.prisma.participantMediaState.findUnique({
        where: {
          mediaSessionId_resolvedIdentityKey: {
            mediaSessionId: session.id,
            resolvedIdentityKey: principal.resolvedIdentityKey,
          },
        },
        select: { id: true },
      });
      if (presence !== null) return;
    }
    const arrival = await this.prisma.lobbyArrival.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
        state: 'ADMITTED',
      },
      select: { id: true },
    });
    if (arrival === null) throw notAdmitted();
  }

  private async meetingIdFromRef(organizationId: string, meetingRef: string): Promise<string> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw invalidToken();
  }
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}

/** Read the snapshot template config's retention-relevant fields (PII-free). */
function readTemplateConfig(config: Prisma.JsonValue): {
  vertical: string | null;
  retentionDefaultDays: number | null;
} {
  if (config !== null && typeof config === 'object' && !Array.isArray(config)) {
    const obj = config as Record<string, unknown>;
    const vertical = typeof obj['vertical'] === 'string' ? obj['vertical'] : null;
    const days =
      typeof obj['retentionDefaultDays'] === 'number' ? obj['retentionDefaultDays'] : null;
    return { vertical, retentionDefaultDays: days };
  }
  return { vertical: null, retentionDefaultDays: null };
}

function invalidToken(): AppException {
  return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'The session token is not valid');
}
function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function notAdmitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'NOT_ADMITTED',
    'You are not admitted to this session',
  );
}
function mediaSessionNotActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEDIA_SESSION_NOT_ACTIVE',
    'The session is not active',
  );
}
function meetingEnded(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEETING_ENDED', 'This meeting has ended');
}
function meetingCancelled(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEETING_CANCELLED', 'This meeting was cancelled');
}
function recordingNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'RECORDING_NOT_PERMITTED',
    'You are not permitted to control recording',
  );
}
function consentNotSatisfied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'CONSENT_NOT_SATISFIED',
    'VmRecording cannot start until the required consent is satisfied',
  );
}
function recordingAlreadyActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_ALREADY_ACTIVE',
    'A recording is already active for this session',
  );
}
function recordingNotActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_NOT_ACTIVE',
    'There is no active recording to stop',
  );
}
function egressStartFailed(): AppException {
  return new AppException(
    HttpStatus.INTERNAL_SERVER_ERROR,
    'INTERNAL_ERROR',
    'The recording could not be started',
  );
}
