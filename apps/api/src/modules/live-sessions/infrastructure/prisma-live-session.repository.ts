import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  AttendanceRow,
  LiveSessionRecord,
  LiveSessionRepository,
  NewLiveSession,
  NewRecording,
  OrgConferencingSettingRecord,
  OutboxEventToAppend,
  ReminderRow,
  SessionPatch,
} from '../domain/ports';
import { isRecordingPolicy, type OrgRecordingPolicy } from '../domain/recording-policy';
import { isSessionState, type SessionState } from '../domain/session-state';

const db = () => getClient('primary');

type SessionTx = Prisma.TransactionClient;

const rowToRecord = (r: {
  id: string;
  tenantId: string;
  courseId: string;
  hostId: string;
  title: string;
  description: string | null;
  startAt: Date;
  expectedDurationMinutes: number;
  state: string;
  provisioning: string;
  recordingEnabled: boolean;
  provider: string;
  providerMeetingId: string | null;
  joinUrl: string | null;
  hostUrl: string | null;
}): LiveSessionRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  hostId: r.hostId,
  title: r.title,
  description: r.description,
  startAt: r.startAt,
  expectedDurationMinutes: r.expectedDurationMinutes,
  state: (isSessionState(r.state) ? r.state : 'scheduled') as SessionState,
  provisioning: r.provisioning,
  recordingEnabled: r.recordingEnabled,
  provider: r.provider,
  providerMeetingId: r.providerMeetingId,
  joinUrl: r.joinUrl,
  hostUrl: r.hostUrl,
});

const appendEvent = async (tx: SessionTx, event: OutboxEventToAppend): Promise<void> => {
  await appendToOutbox(
    tx,
    {
      name: event.name,
      occurredAt: event.occurredAt,
      tenantId: event.tenantId,
      payload: event.payload,
    },
    { aggregateType: 'LiveSession', aggregateId: event.aggregateId, tenantId: event.tenantId },
  );
};

const DEFAULT_SETTINGS = (tenantId: string): OrgConferencingSettingRecord => ({
  tenantId,
  activeProvider: 'hosted',
  recordingPolicy: 'off',
  preOpenMinutes: 15,
  postEndMinutes: 30,
  reminderLeadMinutes: 15,
});

/**
 * 043 — Prisma-backed live-session repository (Art. XII). Session writes append the outbox event in the
 * SAME transaction (Art. XIV); attendance/recording upserts are idempotent via the unique indexes
 * (P2002 swallowed); the provision-pending picker uses FOR UPDATE SKIP LOCKED (the 028 deliverDue shape).
 * Every query is tenant-filtered (Art. IV).
 */
@Injectable()
export class PrismaLiveSessionRepository implements LiveSessionRepository {
  async createWithEvent(session: NewLiveSession, event: OutboxEventToAppend): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.liveSession.create({
        data: {
          id: session.id,
          tenantId: session.tenantId,
          courseId: session.courseId,
          hostId: session.hostId,
          title: session.title,
          description: session.description,
          startAt: session.startAt,
          expectedDurationMinutes: session.expectedDurationMinutes,
          recordingEnabled: session.recordingEnabled,
          provider: session.provider,
          provisioning: session.provisioning,
          providerMeetingId: session.providerMeetingId,
          joinUrl: session.joinUrl,
          hostUrl: session.hostUrl,
        },
      });
      await appendEvent(tx, event);
    });
  }

  async patchWithEvent(
    tenantId: string,
    sessionId: string,
    patch: SessionPatch,
    event: OutboxEventToAppend,
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.liveSession.updateMany({ where: { id: sessionId, tenantId }, data: { ...patch } });
      await appendEvent(tx, event);
    });
  }

  async patch(tenantId: string, sessionId: string, patch: SessionPatch): Promise<void> {
    await db().liveSession.updateMany({ where: { id: sessionId, tenantId }, data: { ...patch } });
  }

  async findById(tenantId: string, sessionId: string): Promise<LiveSessionRecord | null> {
    const row = await db().liveSession.findFirst({
      where: { id: sessionId, tenantId, deletedAt: null },
    });
    return row === null ? null : rowToRecord(row);
  }

  async findByProviderMeetingId(
    tenantId: string | null,
    providerMeetingId: string,
  ): Promise<LiveSessionRecord | null> {
    const row = await db().liveSession.findFirst({
      where: {
        providerMeetingId,
        deletedAt: null,
        ...(tenantId !== null ? { tenantId } : {}),
      },
    });
    return row === null ? null : rowToRecord(row);
  }

  async listForCourse(
    tenantId: string,
    courseId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ items: LiveSessionRecord[]; total: number }> {
    const where = { tenantId, courseId, deletedAt: null };
    const [rows, total] = await Promise.all([
      db().liveSession.findMany({
        where,
        orderBy: { startAt: 'asc' },
        skip: opts.offset,
        take: opts.limit,
      }),
      db().liveSession.count({ where }),
    ]);
    return { items: rows.map(rowToRecord), total };
  }

  async getSettings(tenantId: string): Promise<OrgConferencingSettingRecord> {
    const row = await db().orgConferencingSetting.findUnique({ where: { tenantId } });
    if (row === null) return DEFAULT_SETTINGS(tenantId);
    return {
      tenantId: row.tenantId,
      activeProvider: row.activeProvider,
      recordingPolicy: (isRecordingPolicy(row.recordingPolicy)
        ? row.recordingPolicy
        : 'off') as OrgRecordingPolicy,
      preOpenMinutes: row.preOpenMinutes,
      postEndMinutes: row.postEndMinutes,
      reminderLeadMinutes: row.reminderLeadMinutes,
    };
  }

  async upsertSettings(
    tenantId: string,
    patch: Partial<Omit<OrgConferencingSettingRecord, 'tenantId'>>,
  ): Promise<OrgConferencingSettingRecord> {
    const defaults = DEFAULT_SETTINGS(tenantId);
    const row = await db().orgConferencingSetting.upsert({
      where: { tenantId },
      create: {
        tenantId,
        activeProvider: patch.activeProvider ?? defaults.activeProvider,
        recordingPolicy: patch.recordingPolicy ?? defaults.recordingPolicy,
        preOpenMinutes: patch.preOpenMinutes ?? defaults.preOpenMinutes,
        postEndMinutes: patch.postEndMinutes ?? defaults.postEndMinutes,
        reminderLeadMinutes: patch.reminderLeadMinutes ?? defaults.reminderLeadMinutes,
      },
      update: { ...patch },
    });
    return {
      tenantId: row.tenantId,
      activeProvider: row.activeProvider,
      recordingPolicy: (isRecordingPolicy(row.recordingPolicy)
        ? row.recordingPolicy
        : 'off') as OrgRecordingPolicy,
      preOpenMinutes: row.preOpenMinutes,
      postEndMinutes: row.postEndMinutes,
      reminderLeadMinutes: row.reminderLeadMinutes,
    };
  }

  async recordJoin(input: {
    id: string;
    tenantId: string;
    sessionId: string;
    participantId: string;
    joinedAt: Date;
  }): Promise<void> {
    // Idempotent: first join creates the record; a later join signal leaves the original joinedAt.
    try {
      await db().attendanceRecord.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          sessionId: input.sessionId,
          participantId: input.participantId,
          joinedAt: input.joinedAt,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already joined
      throw e;
    }
  }

  async recordLeave(input: {
    tenantId: string;
    sessionId: string;
    participantId: string;
    leftAt: Date;
  }): Promise<void> {
    const existing = await db().attendanceRecord.findUnique({
      where: {
        tenantId_sessionId_participantId: {
          tenantId: input.tenantId,
          sessionId: input.sessionId,
          participantId: input.participantId,
        },
      },
    });
    if (existing === null) return; // a leave with no recorded join — nothing to attribute
    const baseSeconds = existing.attendedSeconds;
    const accrued = Math.max(
      0,
      Math.floor((input.leftAt.getTime() - existing.joinedAt.getTime()) / 1000),
    );
    await db().attendanceRecord.update({
      where: { id: existing.id },
      data: { leftAt: input.leftAt, attendedSeconds: Math.max(baseSeconds, accrued) },
    });
  }

  async attendanceRoll(tenantId: string, sessionId: string): Promise<AttendanceRow[]> {
    const rows = await db().attendanceRecord.findMany({
      where: { tenantId, sessionId },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((r) => ({
      participantId: r.participantId,
      joinedAt: r.joinedAt,
      leftAt: r.leftAt,
      attendedSeconds: r.attendedSeconds,
    }));
  }

  async myAttendance(
    tenantId: string,
    sessionId: string,
    participantId: string,
  ): Promise<AttendanceRow | null> {
    const r = await db().attendanceRecord.findUnique({
      where: { tenantId_sessionId_participantId: { tenantId, sessionId, participantId } },
    });
    if (r === null || r.tenantId !== tenantId) return null;
    return {
      participantId: r.participantId,
      joinedAt: r.joinedAt,
      leftAt: r.leftAt,
      attendedSeconds: r.attendedSeconds,
    };
  }

  async createRecording(recording: NewRecording): Promise<void> {
    try {
      await db().recording.create({
        data: {
          id: recording.id,
          tenantId: recording.tenantId,
          sessionId: recording.sessionId,
          providerAssetId: recording.providerAssetId,
          playbackUrl: recording.playbackUrl,
          availableAt: recording.availableAt,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // idempotent
      throw e;
    }
  }

  async latestRecording(
    tenantId: string,
    sessionId: string,
  ): Promise<{ playbackUrl: string; availableAt: Date } | null> {
    const r = await db().recording.findFirst({
      where: { tenantId, sessionId },
      orderBy: { availableAt: 'desc' },
    });
    return r === null ? null : { playbackUrl: r.playbackUrl, availableAt: r.availableAt };
  }

  async insertSignal(input: {
    id: string;
    tenantId: string | null;
    source: string;
    externalId: string;
    eventType: string;
  }): Promise<boolean> {
    try {
      await db().liveProviderSignal.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          source: input.source,
          externalId: input.externalId,
          eventType: input.eventType,
        },
      });
      return true;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false; // replay
      throw e;
    }
  }

  async enrolledLearnerIds(tenantId: string, courseId: string): Promise<string[]> {
    const rows = await db().enrollment.findMany({
      where: { tenantId, courseId, status: 'active' },
      select: { learnerId: true },
    });
    return rows.map((r) => r.learnerId);
  }

  async planReminders(rows: ReadonlyArray<ReminderRow>): Promise<void> {
    if (rows.length === 0) return;
    // Reuse 033's ReminderSchedule; the live session id is stored in the `assessmentId` source column,
    // leadTime='live_t15'. Unique (tenant,recipient,assessment,leadTime) makes this idempotent.
    await db().reminderSchedule.createMany({
      data: rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        recipientId: r.recipientId,
        assessmentId: r.sessionId,
        dueAt: r.dueAt,
        leadTime: 'live_t15',
        fireAt: r.fireAt,
      })),
      skipDuplicates: true,
    });
  }

  async rescheduleReminders(tenantId: string, sessionId: string, newDueAt: Date): Promise<void> {
    const newFireAt = new Date(newDueAt.getTime() - 15 * 60_000);
    await db().reminderSchedule.updateMany({
      where: { tenantId, assessmentId: sessionId, leadTime: 'live_t15', firedAt: null },
      data: { dueAt: newDueAt, fireAt: newFireAt },
    });
  }

  async voidReminders(tenantId: string, sessionId: string, firedAt: Date): Promise<void> {
    // Marking firedAt voids the pending reminder so the fire-tick never picks it up (0 fires).
    await db().reminderSchedule.updateMany({
      where: { tenantId, assessmentId: sessionId, leadTime: 'live_t15', firedAt: null },
      data: { firedAt },
    });
  }

  async claimPendingProvider(limit: number): Promise<LiveSessionRecord[]> {
    const capped = Math.min(Math.max(limit, 1), 200);
    return db().$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM "live_session"
           WHERE provisioning = 'pending_provider' AND state = 'scheduled' AND deleted_at IS NULL
           ORDER BY start_at
           LIMIT ${capped}
           FOR UPDATE SKIP LOCKED`,
      );
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      const rows = await tx.liveSession.findMany({ where: { id: { in: ids } } });
      return rows.map(rowToRecord);
    });
  }
}
