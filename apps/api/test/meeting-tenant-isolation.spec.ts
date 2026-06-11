/**
 * T082 — US8 CRITICAL PATH (SC-008): tenant isolation across every meeting
 * surface. Two orgs seeded; org B's meeting/occurrence/join-link/reminder/
 * delegation/.ics/join surfaces return 404/empty for org A's actor — foreign
 * ids indistinguishable from nonexistent (FR-006, Article VII). A foreign
 * :orgId → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting, type CreatedMeeting } from './meetings-helpers.js';

describe('Meeting tenant isolation (T082, CRITICAL PATH)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let meetingB: CreatedMeeting;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    meetingB = await createMeeting(h, orgB, orgB.owner.accessToken, {
      type: 'RECURRING',
      title: 'Org B series',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal: (() => {
        const d = new Date();
        d.setDate(d.getDate() + 2);
        return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T10:00`;
      })(),
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [0], count: 3 },
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('org A cannot read org B meeting via its OWN org path (404)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('NOT_FOUND');
  });

  it("org A using org B's :orgId path → 404 (foreign org id)", async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/meetings/${meetingB.id}`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A meeting list does not contain org B meetings', async () => {
    const res = await api(h, 'GET', `/orgs/${orgA.orgId}/meetings?limit=100`, {
      token: orgA.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const items = res.body['items'] as { id: string }[];
    expect(items.find((m) => m.id === meetingB.id)).toBeUndefined();
  });

  it('org A cannot list org B occurrences (404 on the meeting)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/occurrences`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A cannot read org B join links (404)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/join-links`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A cannot read org B reminders (404)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/reminders`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A cannot export org B .ics (404)', async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/calendar.ics`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A cannot cancel org B meeting (404)', async () => {
    const res = await api(
      h,
      'POST',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/cancel`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A cannot revoke an org B join link (404)', async () => {
    const linkB = await h.prisma.joinLink.findFirst({
      where: { meetingId: meetingB.id },
    });
    const res = await api(
      h,
      'DELETE',
      `/orgs/${orgA.orgId}/meetings/${meetingB.id}/join-links/${linkB!.id}`,
      { token: orgA.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('org A delegations list does not leak org B (empty / own only)', async () => {
    // Org B grants a delegation; org A must not see it.
    const hostB = orgB.owner.accountId;
    // Owner can grant to self-as-host only if host-capable (Owner is). Use a
    // second member as assistant for a clean grant.
    const { addMember } = await import('./helpers.js');
    const assistantB = await addMember(h, orgB, 'ASSISTANT');
    await api(h, 'POST', `/orgs/${orgB.orgId}/delegations`, {
      token: orgB.owner.accessToken,
      body: { hostAccountId: hostB, assistantAccountId: assistantB.accountId },
    });
    const res = await api(h, 'GET', `/orgs/${orgA.orgId}/delegations`, {
      token: orgA.owner.accessToken,
    });
    expect(res.status).toBe(200);
    expect((res.body['items'] as unknown[]).length).toBe(0);
  });
});
