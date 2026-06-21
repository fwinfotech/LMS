import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Meeting, PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TranscriptionEvents } from '../audit/transcription-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  AI_CONSENT_GATE_PORT,
  type AiConsentGatePort,
} from './ai-consent-gate.port.js';
import {
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from '../recording/object-storage.port.js';
import {
  TRANSCRIPTION_PORT,
  type TranscriptionPort,
} from './transcription.port.js';
import {
  SUMMARIZATION_PORT,
  type SummarizationPort,
  type SummaryKind,
} from './summarization.port.js';
import {
  TRANSCRIPTION_RETENTION_POLICY_PORT,
  type TranscriptionRetentionPolicyPort,
} from './transcription-retention-policy.port.js';
import type {
  SummaryResultDto,
  TranscriptionContentDto,
  TranscriptionStateDto,
  TranscriptionStopResultDto,
} from './dto/transcription.dto.js';

/** A host principal resolved from a 002 meeting_host token (the 008/012 resolvePrincipal). */
interface HostPrincipal {
  organizationId: string;
  meetingId: string;
  accountId: string;
  actor: MediaActor;
}

/** The admin actor reading a transcript/summary (the @OrgScoped read). */
export interface TranscriptionReadActor {
  organizationId: string;
  accountId: string;
  correlationId: string;
}

/**
 * Feature 033 — the AI-transcription control-plane service (US1–US5). The @Public host surface
 * (start/stop/summary/state) verifies the 002 meeting_host token IN-HANDLER over the RAW global
 * PrismaClient scoped by the token's `org` claim (the 004/006/008/012 split — never the
 * request-scoped tenant client, so the public path introduces no cycle).
 *
 * Invariants:
 *  - START: the AI-consent gate runs FIRST. BLOCKED ⇒ persist BLOCKED_NO_CONSENT + audit, NO
 *    transcript bytes produced (FR-001, the AI-opt-in headline). ALLOWED ⇒ produce the (mock)
 *    transcript, encrypt-at-rest under a DISTINCT key namespace, sha256 the plaintext, FINALIZE.
 *  - SUMMARY: re-checks AI consent — a withdraw-after-transcript REFUSES the summary (FR-007).
 *  - READ: default-deny + audited (transcription.transcript_accessed / access_denied), tenant-
 *    isolated; a cross-org transcript is NOT_FOUND.
 *  - Audit is PII-FREE: ids / outcome / contentHash / reason only — NEVER transcript/summary text.
 *
 * start+stop are folded into one finalize at stop (the control-plane keeps a transcription
 * lifecycle row; the live streaming is the flagged follow-up). The encrypted blobs use the
 * OBJECT_STORAGE_PORT (the 008 AES-256-GCM filesystem default), reusing RECORDING_ENC_KEY under
 * the DISTINCT transcripts/<org>/<id> + summaries/<org>/<id> namespaces.
 */
@Injectable()
export class TranscriptionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(AI_CONSENT_GATE_PORT) private readonly gate: AiConsentGatePort,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    @Inject(TRANSCRIPTION_PORT) private readonly transcriber: TranscriptionPort,
    @Inject(SUMMARIZATION_PORT) private readonly summarizer: SummarizationPort,
    @Inject(TRANSCRIPTION_RETENTION_POLICY_PORT)
    private readonly retention: TranscriptionRetentionPolicyPort,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
  ) {}

  // --- @Public host surface --------------------------------------------------

  /**
   * Start AI transcription (US1): the AI-consent gate runs FIRST. BLOCKED ⇒ a
   * BLOCKED_NO_CONSENT session + audit, NO transcript. ALLOWED ⇒ create an ACTIVE session.
   * Idempotent per live session (one ACTIVE transcription at a time).
   */
  async start(
    meetingId: string,
    sessionToken: string,
  ): Promise<TranscriptionStateDto> {
    const principal = await this.resolveHost(sessionToken, meetingId);
    const corr = newCorrelationId();
    const session = await this.requireLiveMediaSession(principal);

    const decision = await this.gate.evaluateForStart({
      meetingId: principal.meetingId,
      hostIdentity: `acct:${principal.accountId}`,
    });

    if (decision.outcome !== 'ALLOWED') {
      // Default-deny / AI-opt-in: persist a BLOCKED_NO_CONSENT record + audit; produce NOTHING.
      const blocked = await this.prisma.aiTranscriptionSession.create({
        data: {
          organizationId: principal.organizationId,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          status: 'BLOCKED_NO_CONSENT',
          consentGateOutcome: 'BLOCKED',
          startedByActorType: 'ACCOUNT',
          startedByAccountId: principal.accountId,
          correlationId: corr,
        },
      });
      await this.appendEvent(blocked.id, principal.meetingId, principal.organizationId, {
        eventType: 'CONSENT_GATE_DECISION',
        actor: principal.actor,
        consentOutcome: 'BLOCKED',
        correlationId: corr,
      });
      await this.appendEvent(blocked.id, principal.meetingId, principal.organizationId, {
        eventType: 'BLOCKED_NO_CONSENT',
        actor: principal.actor,
        reason: 'ai_consent_not_satisfied',
        correlationId: corr,
      });
      await this.audit.record(
        TranscriptionEvents.consentDecision({
          organizationId: principal.organizationId,
          actor: principal.actor,
          transcriptionSessionId: blocked.id,
          outcome: 'BLOCKED',
          correlationId: corr,
        }),
      );
      await this.audit.record(
        TranscriptionEvents.blockedNoConsent({
          organizationId: principal.organizationId,
          actor: principal.actor,
          transcriptionSessionId: blocked.id,
          reason: 'ai_consent_not_satisfied',
          correlationId: corr,
        }),
      );
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'AI_CONSENT_NOT_SATISFIED',
        'AI transcription requires AI-processing consent from every applicable participant',
      );
    }

    // ALLOWED — open an ACTIVE transcription (one per live session).
    const existing = await this.prisma.aiTranscriptionSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        status: { in: ['PENDING', 'ACTIVE'] },
      },
    });
    const active =
      existing ??
      (await this.prisma.aiTranscriptionSession.create({
        data: {
          organizationId: principal.organizationId,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          status: 'ACTIVE',
          consentGateOutcome: 'ALLOWED',
          startedByActorType: 'ACCOUNT',
          startedByAccountId: principal.accountId,
          correlationId: corr,
        },
      }));
    if (existing === null) {
      await this.appendEvent(active.id, principal.meetingId, principal.organizationId, {
        eventType: 'CONSENT_GATE_DECISION',
        actor: principal.actor,
        consentOutcome: 'ALLOWED',
        correlationId: corr,
      });
      await this.appendEvent(active.id, principal.meetingId, principal.organizationId, {
        eventType: 'STARTED',
        actor: principal.actor,
        correlationId: corr,
      });
      await this.audit.record(
        TranscriptionEvents.consentDecision({
          organizationId: principal.organizationId,
          actor: principal.actor,
          transcriptionSessionId: active.id,
          outcome: 'ALLOWED',
          correlationId: corr,
        }),
      );
      await this.audit.record(
        TranscriptionEvents.started({
          organizationId: principal.organizationId,
          actor: principal.actor,
          transcriptionSessionId: active.id,
          mediaSessionId: session.id,
          correlationId: corr,
        }),
      );
    }
    return this.toState(active.id, decision.consentNoticeKey);
  }

  /**
   * Stop AI transcription (US1): finalize → produce the (mock) transcript → encrypt-at-rest
   * under the DISTINCT key namespace → sha256 the plaintext → FINALIZED + storage ref +
   * retentionDueAt. PII-free audit (contentHash only).
   */
  async stop(
    meetingId: string,
    sessionToken: string,
  ): Promise<TranscriptionStopResultDto> {
    const principal = await this.resolveHost(sessionToken, meetingId);
    const corr = newCorrelationId();
    const active = await this.prisma.aiTranscriptionSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        status: { in: ['PENDING', 'ACTIVE'] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (active === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NO_ACTIVE_TRANSCRIPTION',
        'There is no active AI transcription to stop',
      );
    }

    let transcript: Uint8Array;
    try {
      const result = await this.transcriber.finalizeTranscript({
        transcriptionSessionId: active.id,
        mediaSessionId: active.mediaSessionId,
        meetingId: active.meetingId,
      });
      transcript = result.transcript;
    } catch {
      await this.prisma.aiTranscriptionSession.updateMany({
        where: { id: active.id, status: { in: ['PENDING', 'ACTIVE'] } },
        data: { status: 'FAILED' },
      });
      await this.appendEvent(active.id, principal.meetingId, principal.organizationId, {
        eventType: 'FAILED',
        actor: principal.actor,
        reason: 'asr_finalize_failed',
        correlationId: corr,
      });
      await this.audit.record(
        TranscriptionEvents.failed({
          organizationId: principal.organizationId,
          actor: principal.actor,
          transcriptionSessionId: active.id,
          reason: 'asr_finalize_failed',
          correlationId: corr,
        }),
      );
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'TRANSCRIPTION_FAILED',
        'The transcription could not be finalized',
      );
    }

    const contentHash = createHash('sha256')
      .update(Buffer.from(transcript))
      .digest('hex');
    const storageKey = `transcripts/${principal.organizationId}/${active.id}`;
    await this.storage.put({ key: storageKey, bytes: transcript });

    const meeting = await this.loadMeeting(principal);
    const finalizedAt = new Date();
    const policy = await this.retention.policyFor({
      meetingId: principal.meetingId,
      finalizedAt,
      vertical: this.verticalOf(meeting),
    });

    await this.prisma.aiTranscriptionSession.update({
      where: { id: active.id },
      data: {
        status: 'FINALIZED',
        storageKey,
        contentHash,
        retentionDueAt: policy.retainUntil,
        legalHold: policy.legalHold,
      },
    });
    await this.appendEvent(active.id, principal.meetingId, principal.organizationId, {
      eventType: 'FINALIZED',
      actor: principal.actor,
      contentHash,
      correlationId: corr,
    });
    await this.audit.record(
      TranscriptionEvents.finalized({
        organizationId: principal.organizationId,
        actor: principal.actor,
        transcriptionSessionId: active.id,
        contentHash,
        correlationId: corr,
      }),
    );
    return { transcriptionSessionId: active.id, status: 'FINALIZED', contentHash };
  }

  /**
   * Generate a post-session summary / SOAP-note draft (US3): RE-CHECKS AI consent — a
   * withdraw-after-transcript REFUSES (no summary, FR-007). Idempotent per (transcript, type).
   */
  async generateSummary(
    meetingId: string,
    sessionToken: string,
    summaryTypeOverride?: SummaryKind,
  ): Promise<SummaryResultDto> {
    const principal = await this.resolveHost(sessionToken, meetingId);
    const corr = newCorrelationId();
    const transcript = await this.prisma.aiTranscriptionSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        status: 'FINALIZED',
        storageKey: { not: null },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (transcript === null || transcript.storageKey === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NO_FINALIZED_TRANSCRIPT',
        'There is no finalized transcript to summarize',
      );
    }

    // RE-CHECK AI consent (FR-007) — a withdrawal after the transcript existed refuses.
    const decision = await this.gate.evaluateForSummary({
      meetingId: principal.meetingId,
    });
    const meeting = await this.loadMeeting(principal);
    const summaryType: SummaryKind =
      summaryTypeOverride ??
      (this.verticalOf(meeting) === 'THERAPY' ? 'SOAP_NOTE' : 'GENERIC');

    if (decision.outcome !== 'ALLOWED') {
      // Withdraw-after-transcript: persist a BLOCKED_NO_CONSENT summary marker + refuse (FR-007).
      await this.prisma.aiSummary.upsert({
        where: {
          transcriptionSessionId_summaryType: {
            transcriptionSessionId: transcript.id,
            summaryType,
          },
        },
        create: {
          organizationId: principal.organizationId,
          transcriptionSessionId: transcript.id,
          meetingId: principal.meetingId,
          summaryType,
          status: 'BLOCKED_NO_CONSENT',
          correlationId: corr,
        },
        update: { status: 'BLOCKED_NO_CONSENT' },
      });
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'AI_CONSENT_NOT_SATISFIED',
        'AI summary generation requires standing AI-processing consent',
      );
    }

    // Read the plaintext transcript (decrypt) → summarize → encrypt the summary at rest.
    const transcriptBytes = await this.storage.get({ key: transcript.storageKey });
    if (transcriptBytes === null) {
      throw new AppException(
        HttpStatus.GONE,
        'TRANSCRIPT_UNAVAILABLE',
        'The transcript media is no longer available',
      );
    }
    const result = await this.summarizer.summarize({
      transcriptionSessionId: transcript.id,
      meetingId: principal.meetingId,
      summaryType,
      transcript: transcriptBytes,
    });
    const contentHash = createHash('sha256')
      .update(Buffer.from(result.summary))
      .digest('hex');
    const summaryRow = await this.prisma.aiSummary.upsert({
      where: {
        transcriptionSessionId_summaryType: {
          transcriptionSessionId: transcript.id,
          summaryType,
        },
      },
      create: {
        organizationId: principal.organizationId,
        transcriptionSessionId: transcript.id,
        meetingId: principal.meetingId,
        summaryType,
        status: 'PENDING',
        correlationId: corr,
      },
      update: {},
    });
    const summaryKey = `summaries/${principal.organizationId}/${summaryRow.id}`;
    await this.storage.put({ key: summaryKey, bytes: result.summary });
    await this.prisma.aiSummary.update({
      where: { id: summaryRow.id },
      data: { status: 'FINALIZED', storageKey: summaryKey, contentHash },
    });
    await this.appendEvent(transcript.id, principal.meetingId, principal.organizationId, {
      eventType: 'SUMMARY_GENERATED',
      actor: principal.actor,
      contentHash,
      correlationId: corr,
    });
    await this.audit.record(
      TranscriptionEvents.summaryGenerated({
        organizationId: principal.organizationId,
        actor: principal.actor,
        transcriptionSessionId: transcript.id,
        summaryId: summaryRow.id,
        summaryType,
        contentHash,
        correlationId: corr,
      }),
    );
    return {
      summaryId: summaryRow.id,
      summaryType,
      status: 'FINALIZED',
      contentHash,
    };
  }

  /** The @Public state read (facts only, NEVER the transcript text). */
  async getState(
    meetingId: string,
    sessionToken: string,
  ): Promise<TranscriptionStateDto> {
    const principal = await this.resolveHost(sessionToken, meetingId);
    const latest = await this.prisma.aiTranscriptionSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
      },
      orderBy: { createdAt: 'desc' },
    });
    const meeting = await this.loadMeeting(principal);
    const decision = await this.gate.evaluateForStart({
      meetingId: principal.meetingId,
      hostIdentity: `acct:${principal.accountId}`,
    });
    if (latest === null) {
      return {
        transcriptionSessionId: '',
        status: 'PENDING',
        consentNoticeKey: decision.consentNoticeKey,
        consentGateOutcome: null,
        contentHash: null,
      };
    }
    void meeting;
    return this.toState(latest.id, decision.consentNoticeKey);
  }

  // --- @OrgScoped admin read (default-deny + audited) ------------------------

  /**
   * Read a stored transcript (US4): default-deny + audited (transcription.transcript_accessed
   * on success / access_denied on a cross-org / missing target). Tenant-isolated — a foreign
   * transcript is NOT_FOUND (recorded as access_denied). Returns the DECRYPTED text.
   */
  async readTranscript(
    transcriptionSessionId: string,
    actor: TranscriptionReadActor,
  ): Promise<TranscriptionContentDto> {
    const session = await this.prisma.aiTranscriptionSession.findFirst({
      where: { id: transcriptionSessionId, organizationId: actor.organizationId },
    });
    if (session === null || session.storageKey === null || session.contentHash === null) {
      await this.recordAccessDenied(transcriptionSessionId, actor, 'not_found_or_unavailable');
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Transcript not found',
      );
    }
    const bytes = await this.storage.get({ key: session.storageKey });
    if (bytes === null) {
      await this.recordAccessDenied(transcriptionSessionId, actor, 'media_unavailable');
      throw new AppException(
        HttpStatus.GONE,
        'TRANSCRIPT_UNAVAILABLE',
        'The transcript media is no longer available',
      );
    }
    await this.recordAccessGranted(session.id, session.meetingId, actor, 'TRANSCRIPT');
    return {
      transcriptionSessionId: session.id,
      content: new TextDecoder().decode(bytes),
      contentHash: session.contentHash,
    };
  }

  /** Read a stored summary (US4): default-deny + audited, tenant-isolated. Returns the text. */
  async readSummary(
    summaryId: string,
    actor: TranscriptionReadActor,
  ): Promise<TranscriptionContentDto> {
    const summary = await this.prisma.aiSummary.findFirst({
      where: { id: summaryId, organizationId: actor.organizationId },
    });
    if (summary === null || summary.storageKey === null || summary.contentHash === null) {
      await this.recordAccessDenied(summaryId, actor, 'not_found_or_unavailable');
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Summary not found');
    }
    const bytes = await this.storage.get({ key: summary.storageKey });
    if (bytes === null) {
      await this.recordAccessDenied(summary.transcriptionSessionId, actor, 'media_unavailable');
      throw new AppException(
        HttpStatus.GONE,
        'SUMMARY_UNAVAILABLE',
        'The summary media is no longer available',
      );
    }
    await this.recordAccessGranted(
      summary.transcriptionSessionId,
      summary.meetingId,
      actor,
      'SUMMARY',
    );
    return {
      transcriptionSessionId: summary.transcriptionSessionId,
      content: new TextDecoder().decode(bytes),
      contentHash: summary.contentHash,
    };
  }

  // --- helpers ---------------------------------------------------------------

  private async toState(
    transcriptionSessionId: string,
    consentNoticeKey: string | null,
  ): Promise<TranscriptionStateDto> {
    const session = await this.prisma.aiTranscriptionSession.findUniqueOrThrow({
      where: { id: transcriptionSessionId },
    });
    return {
      transcriptionSessionId: session.id,
      status: session.status,
      consentNoticeKey,
      consentGateOutcome: session.consentGateOutcome,
      contentHash: session.contentHash,
    };
  }

  private async appendEvent(
    transcriptionSessionId: string,
    meetingId: string,
    organizationId: string,
    p: {
      eventType:
        | 'CONSENT_GATE_DECISION'
        | 'STARTED'
        | 'FINALIZED'
        | 'FAILED'
        | 'BLOCKED_NO_CONSENT'
        | 'SUMMARY_GENERATED'
        | 'TRANSCRIPT_ACCESSED';
      actor: MediaActor;
      consentOutcome?: string;
      contentHash?: string;
      reason?: string;
      correlationId: string;
    },
  ): Promise<void> {
    await this.prisma.aiTranscriptionEvent.create({
      data: {
        organizationId,
        transcriptionSessionId,
        meetingId,
        eventType: p.eventType,
        actorType: p.actor.actorType,
        actorAccountId:
          p.actor.actorType === 'ACCOUNT' ? p.actor.actorAccountId : null,
        actorGuestId: p.actor.actorType === 'GUEST' ? p.actor.actorGuestId : null,
        ...(p.consentOutcome !== undefined ? { consentOutcome: p.consentOutcome } : {}),
        ...(p.contentHash !== undefined ? { contentHash: p.contentHash } : {}),
        ...(p.reason !== undefined ? { reason: p.reason } : {}),
        correlationId: p.correlationId,
      },
    });
  }

  private async recordAccessGranted(
    transcriptionSessionId: string,
    meetingId: string,
    actor: TranscriptionReadActor,
    capability: 'TRANSCRIPT' | 'SUMMARY',
  ): Promise<void> {
    await this.appendEvent(transcriptionSessionId, meetingId, actor.organizationId, {
      eventType: 'TRANSCRIPT_ACCESSED',
      actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
      reason: capability,
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      TranscriptionEvents.transcriptAccessed({
        organizationId: actor.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        transcriptionSessionId,
        capability,
        correlationId: actor.correlationId,
      }),
    );
  }

  private async recordAccessDenied(
    transcriptionSessionId: string,
    actor: TranscriptionReadActor,
    reason: string,
  ): Promise<void> {
    await this.audit.record(
      TranscriptionEvents.accessDenied({
        organizationId: actor.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        transcriptionSessionId,
        reason,
        correlationId: actor.correlationId,
      }),
    );
  }

  private verticalOf(meeting: Meeting): string | null {
    const config = meeting.appliedTemplateConfig;
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }
    const vertical = (config as Record<string, unknown>)['vertical'];
    return typeof vertical === 'string' ? vertical : null;
  }

  private async requireLiveMediaSession(
    principal: HostPrincipal,
  ): Promise<{ id: string }> {
    const session = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
      },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    if (session === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NO_MEDIA_SESSION',
        'There is no media session for this meeting',
      );
    }
    return session;
  }

  private async loadMeeting(principal: HostPrincipal): Promise<Meeting> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Meeting not found');
    }
    return meeting;
  }

  /** Resolve a `meeting_host` token to a host principal (the 008/012 split, raw client). */
  private async resolveHost(
    token: string,
    expectedMeetingId: string,
  ): Promise<HostPrincipal> {
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host === null) throw this.invalidToken();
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
      accountId: meeting.hostAccountId,
      actor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
    };
  }

  private invalidToken(): AppException {
    return new AppException(
      HttpStatus.FORBIDDEN,
      'INVALID_TOKEN',
      'The session token is not valid',
    );
  }
}
