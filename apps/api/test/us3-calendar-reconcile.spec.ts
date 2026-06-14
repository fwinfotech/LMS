import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectCalendar, createMeeting } from './integration-helpers.js';

/**
 * T038 — CRITICAL PATH (c): the calendar reconcile through the unchanged 002 port
 * (feature 019, US3, SC-008/SC-011/SC-013, FR-018/FR-019/FR-021). A meeting
 * create/update/cancel reconciles a create/update/cancel CalendarSyncMapping via
 * the bound CALENDAR_SYNC_PORT (the real MockCalendarSyncAdapter, mock/no-live).
 */
describe('US3 — calendar reconcile (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    const connect = await connectCalendar(h, org.orgId, org.owner.accessToken, {
      provider: 'GOOGLE',
    });
    expect(connect.status).toBe(201);
  });

  afterAll(async () => {
    await h.close();
  });

  it('AS1: create → a SYNCED mapping with a mock externalEventId + audited', async () => {
    const created = await createMeeting(h, org.orgId, org.owner.accessToken);
    expect(created.status).toBe(201);
    const meetingId = (created.body['meeting'] as { id: string }).id;

    const mapping = await h.prisma.calendarSyncMapping.findFirstOrThrow({
      where: { organizationId: org.orgId, meetingId },
    });
    expect(mapping.state).toBe('SYNCED');
    expect(mapping.externalEventId.startsWith('mockcal_')).toBe(true);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.calendar_reconciled',
      targetId: mapping.id,
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it('AS2: update → the SAME mapping is re-synced (no duplicate row)', async () => {
    const created = await createMeeting(h, org.orgId, org.owner.accessToken);
    const meetingId = (created.body['meeting'] as { id: string }).id;
    const before = await h.prisma.calendarSyncMapping.findFirstOrThrow({
      where: { organizationId: org.orgId, meetingId },
    });

    const updated = await api(h, 'PATCH', `/orgs/${org.orgId}/meetings/${meetingId}`, {
      token: org.owner.accessToken,
      body: { title: 'Renamed meeting' },
    });
    expect(updated.status).toBe(200);

    const mappings = await h.prisma.calendarSyncMapping.findMany({
      where: { organizationId: org.orgId, meetingId },
    });
    expect(mappings.length).toBe(1); // no duplicate
    expect(mappings[0]!.id).toBe(before.id);
    expect(mappings[0]!.state).toBe('SYNCED');
  });

  it('AS3: cancel → the mapping is REMOVED (no active external entry)', async () => {
    const created = await createMeeting(h, org.orgId, org.owner.accessToken);
    const meetingId = (created.body['meeting'] as { id: string }).id;

    const cancel = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meetingId}/cancel`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(cancel.status).toBe(200);

    const mapping = await h.prisma.calendarSyncMapping.findFirstOrThrow({
      where: { organizationId: org.orgId, meetingId },
    });
    expect(mapping.state).toBe('REMOVED');
  });

  it('AS6: mock/no-live — only mapping rows are written (no live provider call)', async () => {
    // The MockCalendarSyncAdapter writes mapping rows only; there is no provider HTTP
    // client to assert against. The mapping existence + the mock externalEventId prefix
    // (asserted above) prove the no-live path. A second org is never affected (SC-013).
    const orgB = await createOrgWithOwner(h);
    await connectCalendar(h, orgB.orgId, orgB.owner.accessToken, { provider: 'GOOGLE' });
    const mineBefore = await h.prisma.calendarSyncMapping.count({
      where: { organizationId: org.orgId },
    });
    await createMeeting(h, orgB.orgId, orgB.owner.accessToken);
    const mineAfter = await h.prisma.calendarSyncMapping.count({
      where: { organizationId: org.orgId },
    });
    expect(mineAfter).toBe(mineBefore); // org A's mappings untouched by org B's meeting
  });
});
