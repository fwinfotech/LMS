/**
 * Feature 030 — US1/FR-006 (SC): the server-authoritative resolve-on-session-end sweep.
 * An OPEN privilege interval on an ENDED session is closed RESOLVED_ON_END so no
 * un-redacted privileged span persists past a host disconnect. Idempotent: a second run
 * is a no-op. The sweep is invoked DIRECTLY (Article X — not @Cron-timing-dependent).
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrivilegeResolveSweeper } from '../src/privilege/privilege.sweeper.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('Privilege resolve-on-end sweep (T029, FR-006)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: PrivilegeResolveSweeper;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(PrivilegeResolveSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Seed an ENDED session with one OPEN privilege interval. */
  async function seedEndedSessionWithOpenInterval(): Promise<{
    sessionId: string;
    intervalId: string;
  }> {
    const meeting = await h.prisma.meeting.create({
      data: {
        organizationId: org.orgId,
        createdByAccountId: org.owner.accountId,
        hostAccountId: org.owner.accountId,
        title: 'Resolve Meeting',
        type: 'INSTANT',
        status: 'STARTED',
        timezone: 'UTC',
        durationMinutes: 60,
      },
    });
    const session = await h.prisma.mediaSession.create({
      data: {
        organizationId: org.orgId,
        meetingId: meeting.id,
        roomName: `room-${randomUUID().slice(0, 8)}`,
        endedAt: new Date(), // the session has ENDED
      },
    });
    const interval = await h.prisma.recordingPrivilegeInterval.create({
      data: {
        organizationId: org.orgId,
        mediaSessionId: session.id,
        meetingId: meeting.id,
        openedByAccountId: org.owner.accountId,
        correlationId: randomUUID(),
      },
    });
    return { sessionId: session.id, intervalId: interval.id };
  }

  it('an OPEN interval on an ENDED session → closed RESOLVED_ON_END + audited', async () => {
    const { intervalId } = await seedEndedSessionWithOpenInterval();

    const resolved = await sweeper.resolvePending();
    expect(resolved).toBeGreaterThanOrEqual(1);

    const interval = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: intervalId },
    });
    expect(interval.endedAt).not.toBeNull(); // now closed

    const events = await h.prisma.privilegeIntervalEvent.findMany({
      where: { intervalId, eventType: 'RESOLVED_ON_END' },
    });
    expect(events.length).toBe(1);
    const audited = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'privilege.resolved_on_end',
    });
    expect(audited.length).toBeGreaterThan(0);
  });

  it('a second sweep is an idempotent no-op (no double-close, no second RESOLVED_ON_END)', async () => {
    const { intervalId } = await seedEndedSessionWithOpenInterval();
    await sweeper.resolvePending();
    const closedOnce = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: intervalId },
    });
    const firstEnded = closedOnce.endedAt;

    // A second sweep finds no OPEN interval for this (already-resolved) session.
    await sweeper.resolvePending();
    const after = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: intervalId },
    });
    expect(after.endedAt).toEqual(firstEnded); // unchanged
    const events = await h.prisma.privilegeIntervalEvent.findMany({
      where: { intervalId, eventType: 'RESOLVED_ON_END' },
    });
    expect(events.length).toBe(1); // still exactly one
  });
});
