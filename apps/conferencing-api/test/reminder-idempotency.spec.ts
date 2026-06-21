/**
 * T074 — US7 CRITICAL PATH (SC-009): server-authoritative, exactly-once
 * reminders. US7-AS1: reminders at the default offsets, dueAt = start − offset,
 * reminder.scheduled audited. US7-AS2: running the sweeper TWICE fires each
 * reminder exactly once. US7-AS3: cancel before fire cancels pending reminders.
 * US7-AS4: each occurrence of a series gets its own schedule. US7-AS5: missed
 * tick fired late (stale) or skipped (occurrence passed); past-at-config →
 * inserted SKIPPED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ReminderSweeper } from '../src/meetings/reminder.sweeper.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting, futureIso } from './meetings-helpers.js';

describe('US7 — reminder idempotency (T074, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: ReminderSweeper;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(ReminderSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US7-AS1: scheduled meeting gets reminders at offsets with dueAt = start − offset, audited', async () => {
    const startsAt = futureIso(60 * 24); // 24h out
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Reminders',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt,
      reminderOffsetsMinutes: [1440, 10],
    });
    const reminders = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
      orderBy: { offsetMinutes: 'desc' },
    });
    expect(reminders).toHaveLength(2);
    for (const r of reminders) {
      const expectedDue = new Date(startsAt).getTime() - r.offsetMinutes * 60_000;
      expect(r.dueAt.getTime()).toBeCloseTo(expectedDue, -3);
    }
    // reminder.scheduled audited (the 1440 one is >now so PENDING+scheduled).
    const scheduled = await findAuditEvents(h, {
      action: 'reminder.scheduled',
      organizationId: org.orgId,
    });
    expect(scheduled.length).toBeGreaterThanOrEqual(1);
  });

  it('US7-AS2: running the sweeper twice fires each due reminder exactly once', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Fire once',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(120),
      reminderOffsetsMinutes: [60],
    });
    const occId = meeting.occurrences[0]!.id;
    // Force the single reminder due now (occurrence still upcoming).
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: meeting.id },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await sweeper.sweep();
    await sweeper.sweep(); // duplicate tick

    const rows = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.state).toBe('FIRED');
    // Exactly one reminder.fired audit for this occurrence's reminder.
    const fired = await findAuditEvents(h, {
      action: 'reminder.fired',
      targetId: rows[0]!.id,
    });
    expect(fired).toHaveLength(1);
    void occId;
  });

  it('US7-AS3: cancelling before fire cancels pending reminders (occurrence fires none)', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Cancel reminders',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(120),
      reminderOffsetsMinutes: [60],
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    // Even if we force dueAt to now, a cancelled reminder never fires.
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: meeting.id },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await sweeper.sweep();
    const rows = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(rows.every((r) => r.state === 'CANCELLED')).toBe(true);
    expect(rows.every((r) => r.firedAt === null)).toBe(true);
  });

  it('US7-AS4: each occurrence of a series gets its own reminder schedule', async () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const firstStartLocal = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T10:00`;
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Series reminders',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: {
        freq: 'WEEKLY',
        interval: 1,
        byWeekday: [d.getDay() === 0 ? 6 : d.getDay() - 1],
        count: 3,
      },
      reminderOffsetsMinutes: [60],
    });
    const reminders = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    // One reminder per occurrence.
    const byOccurrence = new Set(reminders.map((r) => r.occurrenceId));
    expect(byOccurrence.size).toBe(3);
  });

  it('US7-AS5: a reminder configured already-past at creation is inserted SKIPPED', async () => {
    // start 30m out, offset 60m → dueAt is 30m in the past → SKIPPED.
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Past reminder',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(30),
      reminderOffsetsMinutes: [60],
    });
    const rows = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.state).toBe('SKIPPED');
    expect(rows[0]!.firedAt).toBeNull();
  });

  it('US7-AS5: a due reminder whose occurrence has passed → SKIPPED, not fired', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Passed occurrence',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(120),
      reminderOffsetsMinutes: [60],
    });
    // Push the occurrence into the past + make the reminder due.
    await h.prisma.meetingOccurrence.updateMany({
      where: { meetingId: meeting.id },
      data: { startsAt: new Date(Date.now() - 3_600_000) },
    });
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: meeting.id },
      data: { dueAt: new Date(Date.now() - 1000), state: 'PENDING' },
    });
    await sweeper.sweep();
    const rows = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(rows[0]!.state).toBe('SKIPPED');
    expect(rows[0]!.firedAt).toBeNull();
  });

  it('US7-AS5: a missed tick fires late with stale:true when the occurrence is still upcoming', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Stale fire',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(180),
      reminderOffsetsMinutes: [60],
    });
    // dueAt was 10 minutes ago (missed tick), occurrence still upcoming.
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: meeting.id },
      data: { dueAt: new Date(Date.now() - 10 * 60_000), state: 'PENDING' },
    });
    await sweeper.sweep();
    const rows = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(rows[0]!.state).toBe('FIRED');
    expect(rows[0]!.stale).toBe(true);
  });
});
