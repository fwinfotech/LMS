import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type { CoursesService } from '../../courses/application/courses.service';
import type { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import type {
  AttendanceRow,
  ConferencingProviderPort,
  LiveSessionRecord,
  LiveSessionRepository,
  NewLiveSession,
  NewRecording,
  OrgConferencingSettingRecord,
  OutboxEventToAppend,
  ProviderMeeting,
  RecordingConsentPort,
  ReminderRow,
  SessionPatch,
} from '../domain/ports';
import { LiveSessionsService } from './live-sessions.service';

let counter = 0;
export const ids: IdGenerator = { uuid: () => `id-${(counter += 1)}` };

export const fixedClock = (iso: string): Clock => ({ now: () => new Date(iso) });

export interface ReminderState {
  id: string;
  tenantId: string;
  recipientId: string;
  sessionId: string;
  dueAt: Date;
  fireAt: Date;
  firedAt: Date | null;
}

/** A deterministic in-memory repository capturing everything the use cases write (Art. XII). */
interface AttendanceRowKeyed {
  sessionId: string;
  tenantId: string;
  participantId: string;
  joinedAt: Date;
  leftAt: Date | null;
  attendedSeconds: number;
}

export class FakeLiveRepo implements LiveSessionRepository {
  sessions = new Map<string, LiveSessionRecord>();
  events: OutboxEventToAppend[] = [];
  attendance: AttendanceRowKeyed[] = [];
  recordings = new Map<string, { playbackUrl: string; availableAt: Date }>();
  signals = new Set<string>();
  reminders: ReminderState[] = [];
  settings = new Map<string, OrgConferencingSettingRecord>();
  rosters = new Map<string, string[]>(); // courseId → learnerIds

  private defaults(tenantId: string): OrgConferencingSettingRecord {
    return {
      tenantId,
      activeProvider: 'hosted',
      recordingPolicy: 'off',
      preOpenMinutes: 15,
      postEndMinutes: 30,
      reminderLeadMinutes: 15,
    };
  }

  async createWithEvent(session: NewLiveSession, event: OutboxEventToAppend): Promise<void> {
    this.sessions.set(session.id, { ...session, state: 'scheduled' });
    this.events.push(event);
  }

  async patchWithEvent(
    tenantId: string,
    sessionId: string,
    patch: SessionPatch,
    event: OutboxEventToAppend,
  ): Promise<void> {
    await this.patch(tenantId, sessionId, patch);
    this.events.push(event);
  }

  async patch(tenantId: string, sessionId: string, patch: SessionPatch): Promise<void> {
    const cur = this.sessions.get(sessionId);
    if (cur === undefined || cur.tenantId !== tenantId) return;
    this.sessions.set(sessionId, { ...cur, ...patch });
  }

  async findById(tenantId: string, sessionId: string): Promise<LiveSessionRecord | null> {
    const s = this.sessions.get(sessionId);
    return s !== undefined && s.tenantId === tenantId ? s : null;
  }

  async findByProviderMeetingId(
    tenantId: string | null,
    providerMeetingId: string,
  ): Promise<LiveSessionRecord | null> {
    for (const s of this.sessions.values()) {
      if (
        s.providerMeetingId === providerMeetingId &&
        (tenantId === null || s.tenantId === tenantId)
      ) {
        return s;
      }
    }
    return null;
  }

  async listForCourse(
    tenantId: string,
    courseId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ items: LiveSessionRecord[]; total: number }> {
    const all = [...this.sessions.values()]
      .filter((s) => s.tenantId === tenantId && s.courseId === courseId)
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    return { items: all.slice(opts.offset, opts.offset + opts.limit), total: all.length };
  }

  async getSettings(tenantId: string): Promise<OrgConferencingSettingRecord> {
    return this.settings.get(tenantId) ?? this.defaults(tenantId);
  }

  async upsertSettings(
    tenantId: string,
    patch: Partial<Omit<OrgConferencingSettingRecord, 'tenantId'>>,
  ): Promise<OrgConferencingSettingRecord> {
    const next = {
      ...(this.settings.get(tenantId) ?? this.defaults(tenantId)),
      ...patch,
      tenantId,
    };
    this.settings.set(tenantId, next);
    return next;
  }

  private findAttendance(sessionId: string, participantId: string): AttendanceRowKeyed | undefined {
    return this.attendance.find(
      (a) => a.sessionId === sessionId && a.participantId === participantId,
    );
  }

  async recordJoin(input: {
    id: string;
    tenantId: string;
    sessionId: string;
    participantId: string;
    joinedAt: Date;
  }): Promise<void> {
    if (this.findAttendance(input.sessionId, input.participantId) !== undefined) return; // idempotent
    this.attendance.push({
      sessionId: input.sessionId,
      tenantId: input.tenantId,
      participantId: input.participantId,
      joinedAt: input.joinedAt,
      leftAt: null,
      attendedSeconds: 0,
    });
  }

  async recordLeave(input: {
    tenantId: string;
    sessionId: string;
    participantId: string;
    leftAt: Date;
  }): Promise<void> {
    const row = this.findAttendance(input.sessionId, input.participantId);
    if (row === undefined) return;
    const accrued = Math.max(
      0,
      Math.floor((input.leftAt.getTime() - row.joinedAt.getTime()) / 1000),
    );
    row.leftAt = input.leftAt;
    row.attendedSeconds = Math.max(row.attendedSeconds, accrued);
  }

  async attendanceRoll(tenantId: string, sessionId: string): Promise<AttendanceRow[]> {
    return this.attendance.filter((a) => a.tenantId === tenantId && a.sessionId === sessionId);
  }

  async myAttendance(
    tenantId: string,
    sessionId: string,
    participantId: string,
  ): Promise<AttendanceRow | null> {
    const row = this.findAttendance(sessionId, participantId);
    return row !== undefined && row.tenantId === tenantId ? row : null;
  }

  async createRecording(recording: NewRecording): Promise<void> {
    this.recordings.set(recording.sessionId, {
      playbackUrl: recording.playbackUrl,
      availableAt: recording.availableAt,
    });
  }

  async latestRecording(
    _tenantId: string,
    sessionId: string,
  ): Promise<{ playbackUrl: string; availableAt: Date } | null> {
    return this.recordings.get(sessionId) ?? null;
  }

  async insertSignal(input: {
    id: string;
    tenantId: string | null;
    source: string;
    externalId: string;
    eventType: string;
  }): Promise<boolean> {
    const key = `${input.source}:${input.externalId}`;
    if (this.signals.has(key)) return false;
    this.signals.add(key);
    return true;
  }

  async enrolledLearnerIds(_tenantId: string, courseId: string): Promise<string[]> {
    return this.rosters.get(courseId) ?? [];
  }

  async planReminders(rows: ReadonlyArray<ReminderRow>): Promise<void> {
    for (const r of rows) {
      const dup = this.reminders.some(
        (x) => x.recipientId === r.recipientId && x.sessionId === r.sessionId,
      );
      if (dup) continue;
      this.reminders.push({ ...r, firedAt: null });
    }
  }

  async rescheduleReminders(_tenantId: string, sessionId: string, newDueAt: Date): Promise<void> {
    for (const r of this.reminders) {
      if (r.sessionId === sessionId && r.firedAt === null) {
        r.dueAt = newDueAt;
        r.fireAt = new Date(newDueAt.getTime() - 15 * 60_000);
      }
    }
  }

  async voidReminders(_tenantId: string, sessionId: string, firedAt: Date): Promise<void> {
    for (const r of this.reminders) {
      if (r.sessionId === sessionId && r.firedAt === null) r.firedAt = firedAt;
    }
  }

  async claimPendingProvider(limit: number): Promise<LiveSessionRecord[]> {
    return [...this.sessions.values()]
      .filter((s) => s.provisioning === 'pending_provider' && s.state === 'scheduled')
      .slice(0, limit);
  }
}

/** A configurable conferencing provider stub — can be forced to fail to exercise pending_provider. */
export class FakeProvider implements ConferencingProviderPort {
  readonly key = 'hosted';
  fail = false;
  constructor(fail = false) {
    this.fail = fail;
  }
  async createMeeting(input: { sessionId: string }): Promise<ProviderMeeting> {
    if (this.fail) throw new Error('provider down');
    return {
      providerMeetingId: `pm-${input.sessionId}`,
      joinUrl: `https://join/${input.sessionId}`,
      hostUrl: `https://host/${input.sessionId}`,
    };
  }
  async updateMeeting(): Promise<void> {}
  async endMeeting(): Promise<void> {}
  async getRecording(): Promise<null> {
    return null;
  }
}

export class FakeRecordingConsent implements RecordingConsentPort {
  granted = new Set<string>();
  async hasRecordingConsent(_tenantId: string, participantId: string): Promise<boolean> {
    return this.granted.has(participantId);
  }
}

/** Minimal CoursesService stub returning a course with the given ownerId for any id. */
export const fakeCourses = (ownerId: string): CoursesService =>
  ({
    get: async (actor: Principal, id: string) => ({ id, ownerId, tenantId: actor.tenantId }),
  }) as unknown as CoursesService;

/** EnrollmentsService stub: enrolled if the learnerId is in the allow set. */
export const fakeEnrollments = (enrolled: Set<string>): EnrollmentsService =>
  ({
    isEnrolled: async (_tenant: string, learnerId: string) =>
      Promise.resolve(enrolled.has(learnerId)),
  }) as unknown as EnrollmentsService;

export const noAudit: AuditRecordPort = { record: async () => {} };

export interface Harness {
  service: LiveSessionsService;
  repo: FakeLiveRepo;
  provider: FakeProvider;
  consent: FakeRecordingConsent;
}

export const makeService = (opts: {
  ownerId: string;
  enrolled?: Set<string>;
  nowIso: string;
  providerFail?: boolean;
}): Harness => {
  const repo = new FakeLiveRepo();
  const provider = new FakeProvider(opts.providerFail ?? false);
  const consent = new FakeRecordingConsent();
  const service = new LiveSessionsService(
    repo,
    provider,
    consent,
    fakeCourses(opts.ownerId),
    fakeEnrollments(opts.enrolled ?? new Set()),
    new PolicyService(),
    ids,
    fixedClock(opts.nowIso),
    noAudit,
  );
  return { service, repo, provider, consent };
};
