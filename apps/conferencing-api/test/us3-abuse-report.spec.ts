/**
 * Feature 027 US3 — abuse reporting (FR-005/FR-006; SC-004). Proven INVARIANTS
 * (named loudly):
 *  - INV-APPEND-ONLY: an abuse_report row cannot be UPDATEd or DELETEd (DB trigger).
 *  - INV-NOTE-NEVER-AUDITED: the free-text note is stored as evidence but NEVER
 *    appears in any audit payload (the only PII field, FR-006).
 *  - INV-STAFF-REVIEW: staff with session:moderate review/resolve/dismiss; each
 *    transition is an APPEND-ONLY event; the report row stays immutable evidence.
 *  - INV-TENANT-ISOLATION: another org's report is invisible (NOT_FOUND).
 *  - INV-DEFAULT-DENY-STAFF: a role without session:moderate is refused 403.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  type CreatedMeeting,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { fileAbuseReport, listAbuseReports, reviewAbuseReport } from './moderation-helpers.js';

const SECRET_NOTE = 'They said my full name SUPER_SECRET_PII_abc123 and threatened me';

describe('US3 — abuse reporting (feature 027)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function setup(): Promise<{
    meeting: CreatedMeeting;
    reporterToken: string;
    reportedParticipantId: string;
  }> {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const reporter = await joinParticipant(
      h,
      meeting,
      `Reporter ${Math.random().toString(36).slice(2, 7)}`,
    );
    const reported = await joinParticipant(
      h,
      meeting,
      `Reported ${Math.random().toString(36).slice(2, 7)}`,
    );
    return {
      meeting,
      reporterToken: reporter.sessionToken,
      reportedParticipantId: reported.participantId,
    };
  }

  it('INV-NOTE-NEVER-AUDITED: a participant files a report; the note is stored but NEVER in the audit payload', async () => {
    const { meeting, reporterToken, reportedParticipantId } = await setup();
    const res = await fileAbuseReport(h, reporterToken, meeting.id, {
      category: 'HARASSMENT',
      reportedParticipantId,
      note: SECRET_NOTE,
    });
    expect(res.status).toBe(201);
    const reportId = res.body['reportId'] as string;
    // The receipt never echoes the note.
    expect(JSON.stringify(res.body)).not.toContain('SUPER_SECRET_PII');

    // The note IS stored as evidence on the row.
    const row = await h.prisma.vmAbuseReport.findUniqueOrThrow({ where: { id: reportId } });
    expect(row.note).toBe(SECRET_NOTE);
    expect(row.category).toBe('HARASSMENT');

    // The audit event carries the category but NEVER the note (FR-006).
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'moderation.abuse_reported',
      targetId: reportId,
    });
    expect(events.length).toBe(1);
    const serialized = JSON.stringify(events[0]);
    expect(serialized).not.toContain('SUPER_SECRET_PII');
    expect(serialized).not.toContain(SECRET_NOTE);
    expect((events[0]?.newValue as { category?: string } | null)?.category).toBe('HARASSMENT');

    // The staff realtime delta also omits the note.
    const pushed = realtime.abuseReports.find((a) => a.payload.reportId === reportId);
    expect(pushed).toBeDefined();
    expect(JSON.stringify(pushed)).not.toContain('SUPER_SECRET_PII');
  });

  it('INV-APPEND-ONLY: an abuse_report row cannot be UPDATEd or DELETEd (DB trigger)', async () => {
    const { meeting, reporterToken } = await setup();
    const res = await fileAbuseReport(h, reporterToken, meeting.id, { category: 'SPAM' });
    const reportId = res.body['reportId'] as string;

    await expect(
      h.prisma.vmAbuseReport.update({ where: { id: reportId }, data: { category: 'OTHER' } }),
    ).rejects.toThrow(/append-only/i);
    await expect(h.prisma.vmAbuseReport.delete({ where: { id: reportId } })).rejects.toThrow(
      /append-only/i,
    );
  });

  it('a report may be filed WITHOUT a reported subject (a general meeting report)', async () => {
    const { meeting, reporterToken } = await setup();
    const res = await fileAbuseReport(h, reporterToken, meeting.id, { category: 'OTHER' });
    expect(res.status).toBe(201);
    const row = await h.prisma.vmAbuseReport.findUniqueOrThrow({
      where: { id: res.body['reportId'] as string },
    });
    expect(row.reportedParticipantId).toBeNull();
  });

  it('INV-STAFF-REVIEW: staff (Owner) reviews → resolves; each transition is an append-only event; the row stays immutable', async () => {
    const { meeting, reporterToken } = await setup();
    const filed = await fileAbuseReport(h, reporterToken, meeting.id, {
      category: 'HATE_SPEECH',
      note: 'x',
    });
    const reportId = filed.body['reportId'] as string;

    // List (Owner has session:moderate org-wide).
    const list = await listAbuseReports(h, org, org.owner.accessToken, meeting.id);
    expect(list.status).toBe(200);
    const reports = list.body['reports'] as {
      reportId: string;
      reportState: string;
      note: string | null;
    }[];
    const found = reports.find((r) => r.reportId === reportId);
    expect(found?.reportState).toBe('OPEN');
    // The reviewer SEES the note (it is shown to staff for the review).
    expect(found?.note).toBe('x');

    // REVIEW → REVIEWING.
    const review = await reviewAbuseReport(h, org, org.owner.accessToken, reportId, 'REVIEW');
    expect(review.status).toBe(200);
    expect(review.body['reportState']).toBe('REVIEWING');

    // RESOLVE → RESOLVED.
    const resolve = await reviewAbuseReport(h, org, org.owner.accessToken, reportId, 'RESOLVE');
    expect(resolve.status).toBe(200);
    expect(resolve.body['reportState']).toBe('RESOLVED');

    // The current state is reflected in the list (derived from events).
    const list2 = await listAbuseReports(h, org, org.owner.accessToken, meeting.id);
    const after = (list2.body['reports'] as { reportId: string; reportState: string }[]).find(
      (r) => r.reportId === reportId,
    );
    expect(after?.reportState).toBe('RESOLVED');

    // The review transitions are append-only events; both review + resolve audited.
    const eventRows = await h.prisma.abuseReportEvent.findMany({
      where: { abuseReportId: reportId },
      orderBy: { createdAt: 'asc' },
    });
    // FILED(OPEN) + REVIEWING + RESOLVED.
    expect(eventRows.map((e) => e.newState)).toEqual(['OPEN', 'REVIEWING', 'RESOLVED']);

    expect(
      (
        await findAuditEvents(h, {
          organizationId: org.orgId,
          action: 'moderation.abuse_review_started',
          targetId: reportId,
        })
      ).length,
    ).toBe(1);
    expect(
      (
        await findAuditEvents(h, {
          organizationId: org.orgId,
          action: 'moderation.abuse_resolved',
          targetId: reportId,
        })
      ).length,
    ).toBe(1);
  });

  it('INV-DEFAULT-DENY-STAFF: a PARTICIPANT member (no session:moderate) is refused 403', async () => {
    const member = await addMember(h, org, 'PARTICIPANT', { displayName: 'No Perm' });
    const res = await listAbuseReports(h, org, member.accessToken);
    expect(res.status).toBe(403);
  });

  it("INV-TENANT-ISOLATION: another org cannot see or review this org's report (NOT_FOUND)", async () => {
    const { meeting, reporterToken } = await setup();
    const filed = await fileAbuseReport(h, reporterToken, meeting.id, { category: 'SPAM' });
    const reportId = filed.body['reportId'] as string;

    const orgB = await createOrgWithOwner(h);
    // Org B's owner cannot review org A's report (the route is scoped to org B's id;
    // the report is not in org B → NOT_FOUND).
    const review = await reviewAbuseReport(h, orgB, orgB.owner.accessToken, reportId, 'REVIEW');
    expect(review.status).toBe(404);

    // Org B's list does not contain org A's report.
    const list = await listAbuseReports(h, orgB, orgB.owner.accessToken);
    const ids = (list.body['reports'] as { reportId: string }[]).map((r) => r.reportId);
    expect(ids).not.toContain(reportId);
  });

  it('HOST own-scope: a HOST reviews reports for OWN meetings only', async () => {
    // The org owner hosts the meeting in setup() (connectedHost uses the owner token),
    // so a different HOST member must NOT see it. A HOST who hosts the meeting sees it.
    const { meeting, reporterToken } = await setup();
    await fileAbuseReport(h, reporterToken, meeting.id, { category: 'SPAM' });

    const otherHost = await addMember(h, org, 'HOST', { displayName: 'Other Host' });
    const list = await listAbuseReports(h, org, otherHost.accessToken);
    expect(list.status).toBe(200);
    // The other host hosts no meeting here → an empty own-scope list.
    expect((list.body['reports'] as unknown[]).length).toBe(0);
  });
});
