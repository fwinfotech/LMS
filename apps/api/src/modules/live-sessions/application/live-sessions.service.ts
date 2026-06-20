import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError, UnauthorizedError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { CoursesService } from '../../courses/application/courses.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { verifyInbound } from '../../integrations/domain/signature';
import {
  InvalidSessionStateError,
  JoinWindowClosedError,
  RecordingConsentRequiredError,
  RecordingNotPermittedError,
  SessionForbiddenError,
} from '../domain/errors';
import { joinState, opensAtOf } from '../domain/join-state';
import type {
  ConferencingProviderPort,
  LiveSessionRecord,
  LiveSessionRepository,
  OrgConferencingSettingRecord,
  RecordingConsentPort,
  ReminderRow,
} from '../domain/ports';
import { windowConfigOf } from '../domain/ports';
import { isRecordingPolicy, recordingOptInAllowed } from '../domain/recording-policy';
import { canCancel, canReschedule } from '../domain/session-state';
import { liveSignalCanonicalBody } from '../domain/signal-message';
import {
  CONFERENCING_PROVIDER,
  LIVE_RECORDING_CONSENT,
  LIVE_SESSION_REPOSITORY,
} from '../live-sessions.tokens';
import type {
  AttendanceRollItem,
  JoinCoordinate,
  MyAttendanceView,
  RecordingView,
  RescheduleInput,
  ScheduleInput,
  SettingsPatch,
  SettingsView,
  SignalInput,
  SignalResult,
} from './dto';
import { type SessionView, toHostView, toLearnerView } from './views';

const MINUTE_MS = 60_000;

/** The provider signing secret per source — env `LIVE_PROVIDER_SECRET_<SOURCE>` (never logged). */
const providerSecret = (source: string): string =>
  process.env[`LIVE_PROVIDER_SECRET_${source.toUpperCase()}`] ?? 'dev-live-provider-secret';

const SIGNAL_EVENT_TYPES = new Set(['participant_joined', 'participant_left', 'recording_ready']);

/**
 * 043 — live-class use cases (Art. III, pure of HTTP/SQL). Scheduling + enrollment-gated join +
 * org-policy/consent-gated recording + attendance from verified provider signals + 023 calendar surfacing
 * (in the calendar module) + 033 join reminders. Clock + IdGenerator injected.
 */
@Injectable()
export class LiveSessionsService {
  constructor(
    @Inject(LIVE_SESSION_REPOSITORY) private readonly repo: LiveSessionRepository,
    @Inject(CONFERENCING_PROVIDER) private readonly provider: ConferencingProviderPort,
    @Inject(LIVE_RECORDING_CONSENT) private readonly recordingConsent: RecordingConsentPort,
    private readonly courses: CoursesService,
    private readonly enrollments: EnrollmentsService,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ── schedule ────────────────────────────────────────────────────────────────────────────────────
  async schedule(actor: Principal, courseId: string, input: ScheduleInput): Promise<SessionView> {
    const course = await this.courses.get(actor, courseId); // throws NotFound for unknown/other tenant
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: course.ownerId })
    ) {
      throw new SessionForbiddenError(
        'Only an instructor of this course may schedule a live session.',
      );
    }
    const settings = await this.repo.getSettings(actor.tenantId);
    const recordingEnabled = input.recordingEnabled ?? false;
    if (!recordingOptInAllowed(settings.recordingPolicy, recordingEnabled)) {
      throw new RecordingNotPermittedError();
    }

    const now = this.clock.now();
    const sessionId = this.ids.uuid();

    // Provider create is attempted inline; a momentary provider outage degrades to pending_provider
    // (FR-002) rather than losing the session — a worker step retries it.
    let provisioning = 'ready';
    let providerMeetingId: string | null = null;
    let joinUrl: string | null = null;
    let hostUrl: string | null = null;
    try {
      const meeting = await this.provider.createMeeting({
        tenantId: actor.tenantId,
        sessionId,
        title: input.title,
        startAt: input.startAt,
        durationMinutes: input.expectedDurationMinutes,
        recordingEnabled,
      });
      providerMeetingId = meeting.providerMeetingId;
      joinUrl = meeting.joinUrl;
      hostUrl = meeting.hostUrl;
    } catch {
      provisioning = 'pending_provider';
    }

    await this.repo.createWithEvent(
      {
        id: sessionId,
        tenantId: actor.tenantId,
        courseId,
        hostId: actor.accountId,
        title: input.title,
        description: input.description ?? null,
        startAt: input.startAt,
        expectedDurationMinutes: input.expectedDurationMinutes,
        recordingEnabled,
        provider: settings.activeProvider,
        provisioning,
        providerMeetingId,
        joinUrl,
        hostUrl,
      },
      {
        name: 'LiveSessionScheduled',
        tenantId: actor.tenantId,
        aggregateId: sessionId,
        occurredAt: now,
        payload: {
          sessionId,
          courseId,
          startAt: input.startAt.toISOString(),
        },
      },
    );

    await this.planJoinReminders(actor.tenantId, courseId, sessionId, input.startAt, settings, now);
    await this.audit.record({
      action: 'live.scheduled',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'live_session',
      resourceId: sessionId,
      occurredAt: now,
    });

    const record = await this.mustLoad(actor.tenantId, sessionId);
    return toHostView(record, settings, now);
  }

  // ── reschedule ──────────────────────────────────────────────────────────────────────────────────
  async reschedule(
    actor: Principal,
    sessionId: string,
    input: RescheduleInput,
  ): Promise<SessionView> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    await this.assertHost(actor, record);
    if (!canReschedule(record.state)) {
      throw new InvalidSessionStateError('Only a scheduled session can be rescheduled.');
    }
    const now = this.clock.now();
    const duration = input.expectedDurationMinutes ?? record.expectedDurationMinutes;

    if (record.providerMeetingId !== null) {
      try {
        await this.provider.updateMeeting(record.providerMeetingId, {
          startAt: input.startAt,
          durationMinutes: duration,
        });
      } catch {
        // provider unavailable on reschedule: keep the new time locally; correlation stays valid.
      }
    }

    await this.repo.patchWithEvent(
      actor.tenantId,
      sessionId,
      { startAt: input.startAt, expectedDurationMinutes: duration },
      {
        name: 'LiveSessionRescheduled',
        tenantId: actor.tenantId,
        aggregateId: sessionId,
        occurredAt: now,
        payload: {
          sessionId,
          courseId: record.courseId,
          oldStartAt: record.startAt.toISOString(),
          newStartAt: input.startAt.toISOString(),
        },
      },
    );
    // Rewrite the pending reminder fireAt to the new time (no past-dated fire — INV-8).
    await this.repo.rescheduleReminders(actor.tenantId, sessionId, input.startAt);
    await this.audit.record({
      action: 'live.rescheduled',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'live_session',
      resourceId: sessionId,
      occurredAt: now,
    });

    const settings = await this.repo.getSettings(actor.tenantId);
    const updated = await this.mustLoad(actor.tenantId, sessionId);
    return toHostView(updated, settings, now);
  }

  // ── cancel ──────────────────────────────────────────────────────────────────────────────────────
  async cancel(actor: Principal, sessionId: string): Promise<{ id: string; state: 'cancelled' }> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    await this.assertHost(actor, record);
    if (record.state === 'cancelled') return { id: sessionId, state: 'cancelled' }; // idempotent
    if (!canCancel(record.state)) {
      throw new InvalidSessionStateError('This session can no longer be cancelled.');
    }
    const now = this.clock.now();
    await this.repo.patchWithEvent(
      actor.tenantId,
      sessionId,
      { state: 'cancelled' },
      {
        name: 'LiveSessionCancelled',
        tenantId: actor.tenantId,
        aggregateId: sessionId,
        occurredAt: now,
        payload: { sessionId, courseId: record.courseId },
      },
    );
    await this.repo.voidReminders(actor.tenantId, sessionId, now); // 0 fires for the old time (INV-8)
    await this.audit.record({
      action: 'live.cancelled',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'live_session',
      resourceId: sessionId,
      occurredAt: now,
    });
    return { id: sessionId, state: 'cancelled' };
  }

  // ── reads ───────────────────────────────────────────────────────────────────────────────────────
  async getSession(actor: Principal, sessionId: string): Promise<SessionView> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    const isHost = this.isHost(actor, record);
    if (!isHost && !(await this.isEnrolled(actor, record.courseId))) {
      throw new SessionForbiddenError();
    }
    const settings = await this.repo.getSettings(actor.tenantId);
    const now = this.clock.now();
    return isHost ? toHostView(record, settings, now) : toLearnerView(record, settings, now);
  }

  async listForCourse(
    actor: Principal,
    courseId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: SessionView[]; page: number; pageSize: number; total: number }> {
    const course = await this.courses.get(actor, courseId);
    const isHost = this.policy.canManageResource(actor, {
      tenantId: actor.tenantId,
      ownerId: course.ownerId,
    });
    if (!isHost && !(await this.isEnrolled(actor, courseId))) {
      throw new SessionForbiddenError();
    }
    const settings = await this.repo.getSettings(actor.tenantId);
    const now = this.clock.now();
    const offset = (page - 1) * pageSize;
    const { items, total } = await this.repo.listForCourse(actor.tenantId, courseId, {
      offset,
      limit: pageSize,
    });
    const views = items.map((r) =>
      isHost ? toHostView(r, settings, now) : toLearnerView(r, settings, now),
    );
    return { items: views, page, pageSize, total };
  }

  // ── join ────────────────────────────────────────────────────────────────────────────────────────
  async getJoinCoordinate(actor: Principal, sessionId: string): Promise<JoinCoordinate> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    const settings = await this.repo.getSettings(actor.tenantId);
    const now = this.clock.now();
    const config = windowConfigOf(settings);
    const state = joinState(record, config, now);

    if (this.isHost(actor, record)) {
      // The host link is distinct and not bound to the join window opening for a learner; still refuse
      // a cancelled/un-provisioned session.
      if (
        record.state === 'cancelled' ||
        record.provisioning !== 'ready' ||
        record.hostUrl === null
      ) {
        throw new JoinWindowClosedError(state, opensAtOf(record, config));
      }
      await this.audit.record({
        action: 'live.host.joined',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'live_session',
        resourceId: sessionId,
        occurredAt: now,
      });
      return { hostUrl: record.hostUrl };
    }

    // INV-2: a learner gets a join coordinate only when enrolled AND the window is open.
    if (!(await this.isEnrolled(actor, record.courseId))) {
      throw new SessionForbiddenError();
    }
    if (state !== 'open' || record.joinUrl === null) {
      throw new JoinWindowClosedError(state, opensAtOf(record, config));
    }
    // INV-6 (CAPTURE side, fail-closed): when this session RECORDS, a learner is admitted to the
    // recorded room only if their recording consent is present. The viewer gate (getRecording) stops
    // PLAYBACK but not CAPTURE — so a minor without guardian `live_recording` consent (or any learner
    // who never consented) would be CAPTURED on join. We refuse the join here instead, the protective
    // enforceable default: no per-participant "do-not-record" capability exists in the provider stub,
    // so refuse-join is the only way to guarantee the participant is never captured. Adults WITH consent
    // (and any learner of a non-recording session) join normally; the recording notice rides along.
    if (record.recordingEnabled) {
      const consented = await this.recordingConsent.hasRecordingConsent(
        actor.tenantId,
        actor.accountId,
      );
      if (!consented) {
        await this.audit.record({
          action: 'live.join.recording_consent_denied',
          tenantId: actor.tenantId,
          actorId: actor.accountId,
          resource: 'live_session',
          resourceId: sessionId,
          occurredAt: now,
        });
        throw new RecordingConsentRequiredError(
          'This session is being recorded. Joining requires your recording consent, or the host must disable recording.',
        );
      }
    }
    await this.audit.record({
      action: 'live.learner.joined',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'live_session',
      resourceId: sessionId,
      occurredAt: now,
    });
    return record.recordingEnabled
      ? { joinUrl: record.joinUrl, recordingNotice: true }
      : { joinUrl: record.joinUrl };
  }

  // ── attendance ──────────────────────────────────────────────────────────────────────────────────
  async attendanceRoll(actor: Principal, sessionId: string): Promise<AttendanceRollItem[]> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    await this.assertHost(actor, record); // host-only (INV-9)
    const rows = await this.repo.attendanceRoll(actor.tenantId, sessionId);
    return rows.map((r) => ({
      participantId: r.participantId,
      joinedAt: r.joinedAt.toISOString(),
      leftAt: r.leftAt?.toISOString() ?? null,
      attendedSeconds: r.attendedSeconds,
    }));
  }

  async myAttendance(actor: Principal, sessionId: string): Promise<MyAttendanceView> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    if (!this.isHost(actor, record) && !(await this.isEnrolled(actor, record.courseId))) {
      throw new SessionForbiddenError();
    }
    // INV-9: a learner reads only their OWN record, keyed on their account id.
    const row = await this.repo.myAttendance(actor.tenantId, sessionId, actor.accountId);
    if (row === null) return { attended: false };
    return {
      attended: true,
      joinedAt: row.joinedAt.toISOString(),
      leftAt: row.leftAt?.toISOString() ?? null,
      attendedSeconds: row.attendedSeconds,
    };
  }

  // ── recording (consent fail-closed) ───────────────────────────────────────────────────────────────
  async getRecording(actor: Principal, sessionId: string): Promise<RecordingView> {
    const record = await this.mustLoad(actor.tenantId, sessionId);
    const isHost = this.isHost(actor, record);
    if (!isHost && !(await this.isEnrolled(actor, record.courseId))) {
      throw new SessionForbiddenError();
    }
    // FIX 3 (defense-in-depth): never serve playback for a session whose per-session recording choice
    // is OFF, even if a Recording row was wrongly persisted (e.g. a stray provider signal). A recording
    // only exists legitimately when recordingEnabled is true.
    if (!record.recordingEnabled) return { available: false };
    // INV-6 (headline): a recording is accessible to a participant only when their recording consent is
    // present — fail-closed (absent consent → refuse; minors default non-recorded). The host, as the
    // course instructor, accesses the roll/recording for accountability but recording access for any
    // PARTICIPANT (learner viewer) is gated. We gate every NON-host viewer on their own consent.
    if (!isHost) {
      const granted = await this.recordingConsent.hasRecordingConsent(
        actor.tenantId,
        actor.accountId,
      );
      if (!granted) throw new RecordingConsentRequiredError();
    }
    const recording = await this.repo.latestRecording(actor.tenantId, sessionId);
    if (recording === null) return { available: false };
    return { available: true, playbackUrl: recording.playbackUrl };
  }

  // ── settings (org admin) ──────────────────────────────────────────────────────────────────────────
  async getSettings(actor: Principal): Promise<SettingsView> {
    this.assertOrgAdmin(actor);
    return this.toSettingsView(await this.repo.getSettings(actor.tenantId));
  }

  async updateSettings(actor: Principal, patch: SettingsPatch): Promise<SettingsView> {
    this.assertOrgAdmin(actor);
    if (patch.recordingPolicy !== undefined && !isRecordingPolicy(patch.recordingPolicy)) {
      throw new InvalidSessionStateError('recordingPolicy must be "off" or "optional".');
    }
    for (const [k, v] of Object.entries({
      preOpenMinutes: patch.preOpenMinutes,
      postEndMinutes: patch.postEndMinutes,
      reminderLeadMinutes: patch.reminderLeadMinutes,
    })) {
      if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
        throw new InvalidSessionStateError(`${k} must be a non-negative integer.`);
      }
    }
    const updated = await this.repo.upsertSettings(actor.tenantId, patch);
    return this.toSettingsView(updated);
  }

  // ── inbound provider signal (verified, deduped, idempotent) ────────────────────────────────────────
  async receiveSignal(input: SignalInput): Promise<SignalResult> {
    const now = this.clock.now();
    // FIX 4: authenticate the dedup key + routing + source, not just the body. The signed message binds
    // source/externalId/eventType to the body (a re-typed/re-keyed/re-sourced replay no longer verifies).
    const canonicalBody = liveSignalCanonicalBody({
      source: input.source,
      externalId: input.externalId,
      eventType: input.eventType,
      rawBody: input.body,
    });
    const verdict = verifyInbound({
      secret: providerSecret(input.source),
      timestamp: input.timestamp,
      body: canonicalBody,
      signature: input.signature,
      nowSec: Math.floor(now.getTime() / 1000),
    });
    if (!verdict.ok) {
      await this.audit.record({
        action: 'live.signal.rejected',
        resource: 'live_provider_signal',
        resourceId: input.externalId,
        metadata: { source: input.source, reason: verdict.reason },
        occurredAt: now,
      });
      throw new UnauthorizedError('Provider signal signature could not be verified.');
    }
    if (!SIGNAL_EVENT_TYPES.has(input.eventType)) {
      // Unknown event type — accept-but-ignore (forward-compat), still dedup it.
    }

    // Correlate to a session by provider meeting id to resolve tenant scope (INV-1).
    const providerMeetingId =
      typeof input.data.providerMeetingId === 'string' ? input.data.providerMeetingId : null;
    const session =
      providerMeetingId !== null
        ? await this.repo.findByProviderMeetingId(null, providerMeetingId)
        : null;
    const tenantId = session?.tenantId ?? null;

    // INV-4: dedup on (source, externalId). A replay is a swallowed no-op.
    const inserted = await this.repo.insertSignal({
      id: this.ids.uuid(),
      tenantId,
      source: input.source,
      externalId: input.externalId,
      eventType: input.eventType,
    });
    if (!inserted) return { accepted: true, duplicate: true };

    if (session !== null) {
      await this.applySignal(session, input, now);
    }
    return { accepted: true, duplicate: false };
  }

  // ── helpers ─────────────────────────────────────────────────────────────────────────────────────
  private async applySignal(
    session: LiveSessionRecord,
    input: SignalInput,
    now: Date,
  ): Promise<void> {
    const data = input.data;
    if (input.eventType === 'participant_joined' || input.eventType === 'participant_left') {
      const participantId = typeof data.participantId === 'string' ? data.participantId : null;
      // INV-5: an unresolvable participant is never mis-attributed — drop it.
      if (participantId === null) return;
      const at = typeof data.at === 'string' ? new Date(data.at) : now;
      if (input.eventType === 'participant_joined') {
        await this.repo.recordJoin({
          id: this.ids.uuid(),
          tenantId: session.tenantId,
          sessionId: session.id,
          participantId,
          joinedAt: at,
        });
      } else {
        await this.repo.recordLeave({
          tenantId: session.tenantId,
          sessionId: session.id,
          participantId,
          leftAt: at,
        });
      }
      return;
    }
    if (input.eventType === 'recording_ready') {
      // FIX 2 (fail-closed): a Recording asset is persisted ONLY for a session whose per-session
      // instructor choice permitted recording. A recording_ready for a recordingEnabled=false session
      // is an UNEXPECTED capture — ignore it (create nothing) and audit the rejection (FR-014).
      if (!session.recordingEnabled) {
        await this.audit.record({
          action: 'live.recording.rejected_unexpected',
          tenantId: session.tenantId,
          resource: 'live_session',
          resourceId: session.id,
          metadata: { source: input.source, externalId: input.externalId },
          occurredAt: now,
        });
        return;
      }
      const providerAssetId =
        typeof data.providerAssetId === 'string' ? data.providerAssetId : null;
      const playbackUrl = typeof data.playbackUrl === 'string' ? data.playbackUrl : null;
      if (providerAssetId === null || playbackUrl === null) return;
      await this.repo.createRecording({
        id: this.ids.uuid(),
        tenantId: session.tenantId,
        sessionId: session.id,
        providerAssetId,
        playbackUrl,
        availableAt: now,
      });
      await this.audit.record({
        action: 'live.recording.available',
        tenantId: session.tenantId,
        resource: 'live_session',
        resourceId: session.id,
        occurredAt: now,
      });
    }
  }

  private async planJoinReminders(
    tenantId: string,
    courseId: string,
    sessionId: string,
    startAt: Date,
    settings: OrgConferencingSettingRecord,
    now: Date,
  ): Promise<void> {
    const fireAt = new Date(startAt.getTime() - settings.reminderLeadMinutes * MINUTE_MS);
    if (fireAt.getTime() <= now.getTime()) return; // no past-dated reminder
    const learnerIds = await this.repo.enrolledLearnerIds(tenantId, courseId);
    const rows: ReminderRow[] = learnerIds.map((recipientId) => ({
      id: this.ids.uuid(),
      tenantId,
      recipientId,
      sessionId,
      dueAt: startAt,
      fireAt,
    }));
    if (rows.length > 0) await this.repo.planReminders(rows);
  }

  private async mustLoad(tenantId: string, sessionId: string): Promise<LiveSessionRecord> {
    const record = await this.repo.findById(tenantId, sessionId);
    if (record === null) throw new NotFoundError('Live session not found.');
    return record;
  }

  private isHost(actor: Principal, record: LiveSessionRecord): boolean {
    return this.policy.canManageResource(actor, {
      tenantId: actor.tenantId,
      ownerId: record.hostId,
    });
  }

  private async assertHost(actor: Principal, record: LiveSessionRecord): Promise<void> {
    if (!this.isHost(actor, record)) {
      throw new SessionForbiddenError('Only an instructor of this course may perform this action.');
    }
  }

  private assertOrgAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new SessionForbiddenError(
        'Only an organization admin may manage conferencing settings.',
      );
    }
  }

  private isEnrolled(actor: Principal, courseId: string): Promise<boolean> {
    return this.enrollments.isEnrolled(actor.tenantId, actor.accountId, courseId);
  }

  private toSettingsView(s: OrgConferencingSettingRecord): SettingsView {
    return {
      activeProvider: s.activeProvider,
      recordingPolicy: s.recordingPolicy,
      preOpenMinutes: s.preOpenMinutes,
      postEndMinutes: s.postEndMinutes,
      reminderLeadMinutes: s.reminderLeadMinutes,
    };
  }
}
