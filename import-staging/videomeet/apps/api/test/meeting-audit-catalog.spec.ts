/**
 * T091 — SC-007: meeting audit-catalog completeness. Drives every code path and
 * asserts that EVERY action in MEETING_ACTIONS (packages/shared) is emitted by
 * at least one path, so the catalog can never silently drift as the feature
 * grows. Also re-runs the reminder sweeper to exercise reminder.fired/skipped.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEETING_ACTIONS } from '@repo/shared';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';
import { ReminderSweeper } from '../src/meetings/reminder.sweeper.js';
import { createMeeting, futureIso } from './meetings-helpers.js';

function nextWeekdayLocal(hour: number): { local: string; weekday: number } {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  const weekday = d.getDay() === 0 ? 6 : d.getDay() - 1;
  const local = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T${`${hour}`.padStart(2, '0')}:00`;
  return { local, weekday };
}

describe('Meeting audit-catalog completeness (T091, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;
  let host: TestMember;
  let assistant: TestMember;
  let sweeper: ReminderSweeper;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    host = await addMember(h, org, 'HOST');
    assistant = await addMember(h, org, 'ASSISTANT');
    sweeper = h.app.get(ReminderSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every MEETING_ACTIONS entry is emitted by at least one code path', async () => {
    const token = org.owner.accessToken;

    // delegation.granted
    await api(h, 'POST', `/orgs/${org.orgId}/delegations`, {
      token,
      body: { hostAccountId: host.accountId, assistantAccountId: assistant.accountId },
    });

    // meeting.created + meeting.started (INSTANT) + joinlink.issued + reminder.scheduled
    const instant = await createMeeting(h, org, token, {
      type: 'INSTANT',
      title: 'Catalog instant',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      reminderOffsetsMinutes: [10],
    });
    // meeting.ended
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${instant.id}/end`, {
      token,
    });

    // scheduled: meeting.updated, meeting.rescheduled, joinlink.revoked
    const scheduled = await createMeeting(h, org, token, {
      type: 'SCHEDULED',
      title: 'Catalog scheduled',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
      reminderOffsetsMinutes: [60],
    });
    await api(h, 'PATCH', `/orgs/${org.orgId}/meetings/${scheduled.id}`, {
      token,
      body: { title: 'Renamed' },
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${scheduled.id}/reschedule`, {
      token,
      body: { startsAt: futureIso(60 * 48) },
    });
    // joinlink.revoked via explicit revoke
    const link = await h.prisma.joinLink.findFirst({
      where: { meetingId: scheduled.id, revokedAt: null },
    });
    await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/meetings/${scheduled.id}/join-links/${link!.id}`,
      { token },
    );
    // meeting.cancelled
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${scheduled.id}/cancel`, {
      token,
    });

    // recurring: occurrence.rescheduled, occurrence.updated, occurrence.skipped,
    // occurrence.cancelled, series.updated, series.cancelled
    const { local, weekday } = nextWeekdayLocal(10);
    const series = await createMeeting(h, org, token, {
      type: 'RECURRING',
      title: 'Catalog series',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal: local,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [weekday], count: 6 },
      reminderOffsetsMinutes: [60],
    });
    const occ = [...series.occurrences].sort((a, b) => a.sequence - b.sequence);
    // occurrence.rescheduled
    await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${series.id}/occurrences/${occ[1]!.id}`,
      {
        token,
        body: {
          startsAt: new Date(
            new Date(occ[1]!.startsAt).getTime() + 86_400_000,
          ).toISOString(),
        },
      },
    );
    // occurrence.updated (duration-only change, no reschedule)
    await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${series.id}/occurrences/${occ[2]!.id}`,
      { token, body: { durationMinutes: 45 } },
    );
    // occurrence.skipped
    await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${series.id}/occurrences/${occ[3]!.id}/skip`,
      { token },
    );
    // occurrence.cancelled
    await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${series.id}/occurrences/${occ[4]!.id}/cancel`,
      { token },
    );
    // series.updated
    await api(h, 'PATCH', `/orgs/${org.orgId}/meetings/${series.id}/series`, {
      token,
      body: {
        firstStartLocal: nextWeekdayLocal(11).local,
        recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [weekday], count: 6 },
      },
    });
    // series.cancelled
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${series.id}/series/cancel`, {
      token,
    });

    // reminder.fired + reminder.skipped via the sweeper.
    const fireMeeting = await createMeeting(h, org, token, {
      type: 'SCHEDULED',
      title: 'Fire',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(180),
      reminderOffsetsMinutes: [60],
    });
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: fireMeeting.id },
      data: { dueAt: new Date(Date.now() - 1000), state: 'PENDING' },
    });
    await sweeper.sweep();
    // reminder.skipped (occurrence passed) — push another occurrence into the past
    const skipMeeting = await createMeeting(h, org, token, {
      type: 'SCHEDULED',
      title: 'SkipFire',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(180),
      reminderOffsetsMinutes: [60],
    });
    await h.prisma.meetingOccurrence.updateMany({
      where: { meetingId: skipMeeting.id },
      data: { startsAt: new Date(Date.now() - 3_600_000) },
    });
    await h.prisma.reminderScheduleEntry.updateMany({
      where: { meetingId: skipMeeting.id },
      data: { dueAt: new Date(Date.now() - 1000), state: 'PENDING' },
    });
    await sweeper.sweep();

    // delegation.revoked
    const dlg = await h.prisma.meetingDelegation.findFirst({
      where: { organizationId: org.orgId, revokedAt: null },
    });
    await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/delegations/${dlg!.id}`,
      { token },
    );

    // Now assert every catalog action appears at least once for this org.
    const events = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      select: { action: true },
    });
    const seen = new Set(events.map((e) => e.action));
    const missing = MEETING_ACTIONS.filter((a) => !seen.has(a));
    expect(missing, `actions never emitted: ${missing.join(', ')}`).toEqual([]);
  });
});
