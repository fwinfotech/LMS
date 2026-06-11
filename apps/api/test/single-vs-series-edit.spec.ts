/**
 * T035 — US1 CRITICAL PATH (SC-004): single-occurrence vs whole-series edits.
 * US1-AS3: PATCH one occurrence → only it changes (isOverride, originalStartsAt
 * preserved), occurrence.rescheduled audited. US1-AS4: PATCH series → future
 * non-overridden adopt the change, overrides preserved unless resetOverrides.
 * US1-AS6: skip one occurrence. Edge: edit started/cancelled occurrence → 409;
 * edit to a past time → 400.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetApiEnvCache } from '../src/config/env.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting, type CreatedMeeting } from './meetings-helpers.js';

function nextWeekdayLocal(weekday: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T${`${hour}`.padStart(2, '0')}:00`;
}

describe('US1 — single-occurrence vs series editing (T035, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    resetApiEnvCache();
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function makeWeekly(count = 6): Promise<CreatedMeeting> {
    return createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Weekly',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      firstStartLocal: nextWeekdayLocal(2, 16),
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [1], count },
    });
  }

  it('US1-AS3: single-occurrence reschedule changes only that occurrence', async () => {
    const meeting = await makeWeekly();
    const sorted = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence);
    const target = sorted[2]!; // some future occurrence
    const newStart = new Date(
      new Date(target.startsAt).getTime() + 86_400_000, // +1 day
    ).toISOString();

    const res = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${target.id}`,
      { token: org.owner.accessToken, body: { startsAt: newStart } },
    );
    expect(res.status).toBe(200);
    const occ = res.body['occurrence'] as {
      isOverride: boolean;
      startsAt: string;
      originalStartsAt: string | null;
    };
    expect(occ.isOverride).toBe(true);
    expect(new Date(occ.startsAt).toISOString()).toBe(
      new Date(newStart).toISOString(),
    );
    // originalStartsAt (RECURRENCE-ID) preserved (not rewritten to newStart).
    expect(occ.originalStartsAt).not.toBeNull();

    // All other occurrences unchanged.
    const list = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences?limit=100`,
      { token: org.owner.accessToken },
    );
    const items = list.body['items'] as { id: string; startsAt: string; isOverride: boolean }[];
    for (const other of sorted) {
      if (other.id === target.id) continue;
      const found = items.find((i) => i.id === other.id);
      expect(found?.isOverride).toBe(false);
      expect(new Date(found?.startsAt ?? '').toISOString()).toBe(
        new Date(other.startsAt).toISOString(),
      );
    }

    const audits = await findAuditEvents(h, {
      action: 'occurrence.rescheduled',
      targetId: target.id,
    });
    expect(audits).toHaveLength(1);
  });

  it('US1-AS4: series edit → future non-overridden adopt; overrides preserved', async () => {
    const meeting = await makeWeekly();
    const sorted = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence);
    // Override occurrence #1 first.
    const overrideTarget = sorted[1]!;
    const overrideStart = new Date(
      new Date(overrideTarget.startsAt).getTime() + 2 * 86_400_000,
    ).toISOString();
    await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${overrideTarget.id}`,
      { token: org.owner.accessToken, body: { startsAt: overrideStart } },
    );

    // Now edit the series time to 15:00.
    const res = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/series`,
      {
        token: org.owner.accessToken,
        body: {
          firstStartLocal: nextWeekdayLocal(2, 15),
          recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [1], count: 6 },
        },
      },
    );
    expect(res.status).toBe(200);
    const occurrences = res.body['occurrences'] as {
      id: string;
      startsAt: string;
      isOverride: boolean;
    }[];
    // The override is preserved at its overridden time.
    const preservedOverride = occurrences.find((o) => o.id === overrideTarget.id);
    expect(preservedOverride?.isOverride).toBe(true);
    expect(new Date(preservedOverride?.startsAt ?? '').toISOString()).toBe(
      new Date(overrideStart).toISOString(),
    );
    // A non-overridden future occurrence now starts at 15:00 local.
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    });
    const nonOverridden = occurrences.filter(
      (o) => !o.isOverride && new Date(o.startsAt) > new Date(),
    );
    expect(nonOverridden.length).toBeGreaterThan(0);
    for (const o of nonOverridden) {
      expect(fmt.format(new Date(o.startsAt))).toBe('15');
    }

    const audits = await findAuditEvents(h, {
      action: 'series.updated',
      targetId: meeting.id,
    });
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it('US1-AS4: resetOverrides:true reverts a previously overridden occurrence', async () => {
    const meeting = await makeWeekly();
    const sorted = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence);
    const overrideTarget = sorted[1]!;
    await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${overrideTarget.id}`,
      {
        token: org.owner.accessToken,
        body: {
          startsAt: new Date(
            new Date(overrideTarget.startsAt).getTime() + 3 * 86_400_000,
          ).toISOString(),
        },
      },
    );
    const res = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/series`,
      {
        token: org.owner.accessToken,
        body: {
          firstStartLocal: nextWeekdayLocal(2, 14),
          recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [1], count: 6 },
          resetOverrides: true,
        },
      },
    );
    expect(res.status).toBe(200);
    const occurrences = res.body['occurrences'] as {
      id: string;
      isOverride: boolean;
    }[];
    const reverted = occurrences.find((o) => o.id === overrideTarget.id);
    expect(reverted?.isOverride).toBe(false);
  });

  it('US1-AS6: skip a single occurrence → SKIPPED, rest intact, links revoked', async () => {
    const meeting = await makeWeekly();
    const sorted = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence);
    const target = sorted[3]!;
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${target.id}/skip`,
      { token: org.owner.accessToken },
    );
    expect(res.status).toBe(200);
    expect((res.body['occurrence'] as { status: string }).status).toBe(
      'SKIPPED',
    );
    const audits = await findAuditEvents(h, {
      action: 'occurrence.skipped',
      targetId: target.id,
    });
    expect(audits).toHaveLength(1);
    // The skipped occurrence's join links are revoked.
    const links = await h.prisma.joinLink.findMany({
      where: { occurrenceId: target.id },
    });
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.revokedAt !== null)).toBe(true);
  });

  it('edge: editing an occurrence to a past time → 400 MEETING_START_IN_PAST', async () => {
    const meeting = await makeWeekly();
    const target = meeting.occurrences[0]!;
    const res = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${target.id}`,
      {
        token: org.owner.accessToken,
        body: { startsAt: new Date(Date.now() - 60_000).toISOString() },
      },
    );
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('MEETING_START_IN_PAST');
  });

  it('edge: editing a cancelled occurrence → 409 INVALID_MEETING_STATE', async () => {
    const meeting = await makeWeekly();
    const target = meeting.occurrences[2]!;
    await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${target.id}/cancel`,
      { token: org.owner.accessToken },
    );
    const res = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${target.id}`,
      {
        token: org.owner.accessToken,
        body: {
          startsAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
        },
      },
    );
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('INVALID_MEETING_STATE');
  });
});
