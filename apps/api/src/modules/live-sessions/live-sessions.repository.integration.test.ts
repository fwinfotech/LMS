import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaLiveSessionRepository } from './infrastructure/prisma-live-session.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const repo = new PrismaLiveSessionRepository();
const START = new Date('2026-07-01T10:00:00.000Z');

const newSession = (tenantId: string, provisioning = 'pending_provider') => {
  const id = randomUUID();
  return {
    id,
    tenantId,
    courseId: randomUUID(),
    hostId: randomUUID(),
    title: 'S',
    description: null,
    startAt: START,
    expectedDurationMinutes: 60,
    recordingEnabled: false,
    provider: 'hosted',
    provisioning,
    providerMeetingId: provisioning === 'ready' ? `pm-${id}` : null,
    joinUrl: provisioning === 'ready' ? 'https://join' : null,
    hostUrl: provisioning === 'ready' ? 'https://host' : null,
  };
};

describe.skipIf(!hasTestDb)('043 PrismaLiveSessionRepository (DB)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('persists the session AND its outbox event in one transaction', async () => {
    const tenantId = randomUUID();
    const s = newSession(tenantId, 'ready');
    await repo.createWithEvent(s, {
      name: 'LiveSessionScheduled',
      tenantId,
      aggregateId: s.id,
      occurredAt: START,
      payload: { sessionId: s.id, courseId: s.courseId },
    });
    expect(await repo.findById(tenantId, s.id)).not.toBeNull();
    const events = await db.outboxEvent.findMany({ where: { aggregateId: s.id } });
    expect(events).toHaveLength(1);
    expect(events[0]!.eventType).toBe('LiveSessionScheduled');
  });

  it('the SKIP-LOCKED picker returns each pending row, and ready rows are excluded', async () => {
    const tenantId = randomUUID();
    const pending = newSession(tenantId, 'pending_provider');
    const ready = newSession(tenantId, 'ready');
    await repo.createWithEvent(pending, {
      name: 'LiveSessionScheduled',
      tenantId,
      aggregateId: pending.id,
      occurredAt: START,
      payload: {},
    });
    await repo.createWithEvent(ready, {
      name: 'LiveSessionScheduled',
      tenantId,
      aggregateId: ready.id,
      occurredAt: START,
      payload: {},
    });
    const claimed = await repo.claimPendingProvider(10);
    expect(claimed.map((c) => c.id)).toEqual([pending.id]);
  });

  it('reminders reuse 033 ReminderSchedule (leadKind live_t15) and reschedule rewrites fireAt; cancel voids', async () => {
    const tenantId = randomUUID();
    const sessionId = randomUUID();
    const recipientId = randomUUID();
    await repo.planReminders([
      {
        id: randomUUID(),
        tenantId,
        recipientId,
        sessionId,
        dueAt: START,
        fireAt: new Date(START.getTime() - 15 * 60_000),
      },
    ]);
    const before = await db.reminderSchedule.findFirst({
      where: { tenantId, assessmentId: sessionId, leadTime: 'live_t15' },
    });
    expect(before).not.toBeNull();
    expect(before!.fireAt.toISOString()).toBe('2026-07-01T09:45:00.000Z');

    const newStart = new Date('2026-07-02T10:00:00.000Z');
    await repo.rescheduleReminders(tenantId, sessionId, newStart);
    const after = await db.reminderSchedule.findFirst({
      where: { tenantId, assessmentId: sessionId, leadTime: 'live_t15' },
    });
    expect(after!.fireAt.toISOString()).toBe('2026-07-02T09:45:00.000Z');
    expect(after!.firedAt).toBeNull();

    await repo.voidReminders(tenantId, sessionId, new Date('2026-07-02T08:00:00.000Z'));
    const voided = await db.reminderSchedule.findFirst({
      where: { tenantId, assessmentId: sessionId, leadTime: 'live_t15' },
    });
    expect(voided!.firedAt).not.toBeNull(); // voided → never fires for the old time
  });

  it('settings lazily default to hosted/off and persist updates per tenant', async () => {
    const tenantId = randomUUID();
    const defaults = await repo.getSettings(tenantId);
    expect(defaults).toMatchObject({ activeProvider: 'hosted', recordingPolicy: 'off' });
    const updated = await repo.upsertSettings(tenantId, {
      recordingPolicy: 'optional',
      preOpenMinutes: 5,
    });
    expect(updated.recordingPolicy).toBe('optional');
    expect(updated.preOpenMinutes).toBe(5);
    const reread = await repo.getSettings(tenantId);
    expect(reread.recordingPolicy).toBe('optional');
  });
});
