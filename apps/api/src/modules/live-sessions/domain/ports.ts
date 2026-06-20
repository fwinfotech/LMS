import type { JoinWindowConfig } from './join-window';
import type { OrgRecordingPolicy } from './recording-policy';
import type { SessionState } from './session-state';

/**
 * 043 — domain ports (Art. XII). The conferencing provider, the persistence repository, the recording
 * consent resolver (fail-closed for minors), and the reminder writer all sit behind interfaces; concrete
 * adapters live in `infrastructure/`. Use cases depend only on these shapes — no SQL/HTTP/SDK leaks in.
 */

// ── ProviderMeeting (the adapter's createMeeting result) ────────────────────────────────────────────
export interface ProviderMeeting {
  readonly providerMeetingId: string;
  readonly joinUrl: string;
  readonly hostUrl: string;
}

export interface ProviderRecording {
  readonly providerAssetId: string;
  readonly playbackUrl: string;
}

/**
 * The single replaceable conferencing-provider boundary (FR-003). The shipped default is a deterministic
 * network-free stub (`HostedConferencingAdapter`); real Zoom/Meet/BBB adapters slot behind the same port.
 */
export interface ConferencingProviderPort {
  /** Provider key this adapter serves (e.g. `hosted`). */
  readonly key: string;
  createMeeting(input: {
    tenantId: string;
    sessionId: string;
    title: string;
    startAt: Date;
    durationMinutes: number;
    recordingEnabled: boolean;
  }): Promise<ProviderMeeting>;
  updateMeeting(
    providerMeetingId: string,
    input: { startAt: Date; durationMinutes: number },
  ): Promise<void>;
  endMeeting(providerMeetingId: string): Promise<void>;
  getRecording(providerMeetingId: string): Promise<ProviderRecording | null>;
}

// ── Persistence-agnostic records ────────────────────────────────────────────────────────────────────
export interface LiveSessionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly hostId: string;
  readonly title: string;
  readonly description: string | null;
  readonly startAt: Date;
  readonly expectedDurationMinutes: number;
  readonly state: SessionState;
  readonly provisioning: string;
  readonly recordingEnabled: boolean;
  readonly provider: string;
  readonly providerMeetingId: string | null;
  readonly joinUrl: string | null;
  readonly hostUrl: string | null;
}

export interface NewLiveSession {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly hostId: string;
  readonly title: string;
  readonly description: string | null;
  readonly startAt: Date;
  readonly expectedDurationMinutes: number;
  readonly recordingEnabled: boolean;
  readonly provider: string;
  readonly provisioning: string;
  readonly providerMeetingId: string | null;
  readonly joinUrl: string | null;
  readonly hostUrl: string | null;
}

export interface SessionPatch {
  readonly startAt?: Date;
  readonly expectedDurationMinutes?: number;
  readonly state?: SessionState;
  readonly provisioning?: string;
  readonly providerMeetingId?: string | null;
  readonly joinUrl?: string | null;
  readonly hostUrl?: string | null;
}

export interface OrgConferencingSettingRecord {
  readonly tenantId: string;
  readonly activeProvider: string;
  readonly recordingPolicy: OrgRecordingPolicy;
  readonly preOpenMinutes: number;
  readonly postEndMinutes: number;
  readonly reminderLeadMinutes: number;
}

export interface AttendanceRow {
  readonly participantId: string;
  readonly joinedAt: Date;
  readonly leftAt: Date | null;
  readonly attendedSeconds: number;
}

export const windowConfigOf = (s: OrgConferencingSettingRecord): JoinWindowConfig => ({
  preOpenMinutes: s.preOpenMinutes,
  postEndMinutes: s.postEndMinutes,
});

export interface NewRecording {
  readonly id: string;
  readonly tenantId: string;
  readonly sessionId: string;
  readonly providerAssetId: string;
  readonly playbackUrl: string;
  readonly availableAt: Date;
}

/** A domain event to append to the outbox transactionally with a session write. */
export interface OutboxEventToAppend {
  readonly name: string;
  readonly tenantId: string;
  readonly aggregateId: string;
  readonly occurredAt: Date;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** A reminder row to (re)plan for one recipient (reuses 033's ReminderSchedule via leadKind 'live_t15'). */
export interface ReminderRow {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientId: string;
  readonly sessionId: string;
  readonly dueAt: Date;
  readonly fireAt: Date;
}

/**
 * 043 — the live-session repository (Art. XII). Hides all SQL + the transactional outbox append + the
 * idempotent attendance/recording upserts + the SKIP-LOCKED provision-pending picker. Every query is
 * tenant-scoped (Art. IV).
 */
export interface LiveSessionRepository {
  // session lifecycle ────────────────────────────────────────────────────────
  /** Create a session and append its outbox event in one transaction. */
  createWithEvent(session: NewLiveSession, event: OutboxEventToAppend): Promise<void>;
  /** Patch a session and append an outbox event in one transaction. */
  patchWithEvent(
    tenantId: string,
    sessionId: string,
    patch: SessionPatch,
    event: OutboxEventToAppend,
  ): Promise<void>;
  /** Patch a session WITHOUT an event (worker provisioning). */
  patch(tenantId: string, sessionId: string, patch: SessionPatch): Promise<void>;
  findById(tenantId: string, sessionId: string): Promise<LiveSessionRecord | null>;
  /** Correlate an inbound provider signal back to its session by provider meeting id. */
  findByProviderMeetingId(
    tenantId: string | null,
    providerMeetingId: string,
  ): Promise<LiveSessionRecord | null>;
  listForCourse(
    tenantId: string,
    courseId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ items: LiveSessionRecord[]; total: number }>;

  // settings ─────────────────────────────────────────────────────────────────
  getSettings(tenantId: string): Promise<OrgConferencingSettingRecord>;
  upsertSettings(
    tenantId: string,
    patch: Partial<Omit<OrgConferencingSettingRecord, 'tenantId'>>,
  ): Promise<OrgConferencingSettingRecord>;

  // attendance ───────────────────────────────────────────────────────────────
  /** Idempotent attendance upsert keyed on (tenant, session, participant). */
  recordJoin(input: {
    id: string;
    tenantId: string;
    sessionId: string;
    participantId: string;
    joinedAt: Date;
  }): Promise<void>;
  /** Accumulate attended seconds + set leftAt on the existing record (no-op if no join). */
  recordLeave(input: {
    tenantId: string;
    sessionId: string;
    participantId: string;
    leftAt: Date;
  }): Promise<void>;
  attendanceRoll(tenantId: string, sessionId: string): Promise<AttendanceRow[]>;
  myAttendance(
    tenantId: string,
    sessionId: string,
    participantId: string,
  ): Promise<AttendanceRow | null>;

  // recording ────────────────────────────────────────────────────────────────
  createRecording(recording: NewRecording): Promise<void>;
  latestRecording(
    tenantId: string,
    sessionId: string,
  ): Promise<{ playbackUrl: string; availableAt: Date } | null>;

  // inbound signal dedup ledger ────────────────────────────────────────────────
  /** Insert the dedup ledger row; returns false if it already existed (a replay → no-op). */
  insertSignal(input: {
    id: string;
    tenantId: string | null;
    source: string;
    externalId: string;
    eventType: string;
  }): Promise<boolean>;

  // enrollment roster (for reminder fan-out) ───────────────────────────────────
  /** The active-enrollment learner ids for a course (tenant-scoped). */
  enrolledLearnerIds(tenantId: string, courseId: string): Promise<string[]>;

  // reminders (033 reuse) ──────────────────────────────────────────────────────
  /** Insert join reminders (skip duplicates) for the given recipients (leadKind 'live_t15'). */
  planReminders(rows: ReadonlyArray<ReminderRow>): Promise<void>;
  /** Rewrite the pending reminder fireAt for a rescheduled session (no past-dated fire). */
  rescheduleReminders(tenantId: string, sessionId: string, newDueAt: Date): Promise<void>;
  /** Void (mark fired) the pending reminders for a cancelled session. */
  voidReminders(tenantId: string, sessionId: string, firedAt: Date): Promise<void>;

  // worker ──────────────────────────────────────────────────────────────────────
  /** Claim a batch of pending-provider sessions via FOR UPDATE SKIP LOCKED. */
  claimPendingProvider(limit: number): Promise<LiveSessionRecord[]>;
}

/**
 * 043 — recording consent resolver port (Art. VI, fail-closed). Resolves whether a participant has the
 * required recording consent, accounting for minors (a minor without the required guardian consent →
 * false, the protective default). Backed by 009 ConsentService + 036 guardian-consent resolution.
 */
export interface RecordingConsentPort {
  hasRecordingConsent(tenantId: string, participantId: string): Promise<boolean>;
}
