import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import { BreachCohortService } from './breach-cohort.service.js';
import { BreachNotificationDispatcher } from './breach-notification.dispatcher.js';

/**
 * Feature 022 — cohort dedupe / erased-exclusion + dedupe-key shape (unit). The cohort
 * service is exercised against a hand-stubbed PrismaClient (no DB) so the DISTINCT +
 * erased-exclusion + recording→meeting folding logic is asserted in isolation.
 */

interface StubData {
  recordings: Array<{ id: string; meetingId: string; organizationId: string }>;
  attendance: Array<{
    organizationId: string;
    meetingId: string;
    accountId: string | null;
    guestIdentityId: string | null;
  }>;
  guests: Array<{
    id: string;
    organizationId: string;
    meetingRef: string;
    erasedAt: Date | null;
  }>;
}

function stubPrisma(data: StubData): PrismaClient {
  const inList = (value: unknown, list: unknown): boolean =>
    Array.isArray((list as { in?: unknown[] } | undefined)?.in)
      ? ((list as { in: unknown[] }).in as unknown[]).includes(value)
      : false;

  return {
    recording: {
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          data.recordings
            .filter(
              (r) =>
                r.organizationId === where['organizationId'] &&
                inList(r.id, where['id']),
            )
            .map((r) => ({ meetingId: r.meetingId })),
        ),
    },
    attendanceRecord: {
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          data.attendance
            .filter(
              (a) =>
                a.organizationId === where['organizationId'] &&
                inList(a.meetingId, where['meetingId']),
            )
            .map((a) => ({
              accountId: a.accountId,
              guestIdentityId: a.guestIdentityId,
            })),
        ),
    },
    guestIdentity: {
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          data.guests
            .filter((g) => {
              if (g.organizationId !== where['organizationId']) return false;
              if (where['erasedAt'] === null && g.erasedAt !== null) return false;
              if (where['meetingRef'] !== undefined) {
                return inList(g.meetingRef, where['meetingRef']);
              }
              if (where['id'] !== undefined) {
                return inList(g.id, where['id']);
              }
              return true;
            })
            .map((g) => ({ id: g.id })),
        ),
    },
  } as unknown as PrismaClient;
}

describe('BreachNotificationDispatcher.dedupeKey shape', () => {
  it('is `{incidentId}:{audience}:{recipientRef}`', () => {
    expect(
      BreachNotificationDispatcher.dedupeKey('inc-1', 'BOARD', 'board'),
    ).toBe('inc-1:BOARD:board');
    expect(
      BreachNotificationDispatcher.dedupeKey('inc-1', 'PRINCIPAL', 'acct:a1'),
    ).toBe('inc-1:PRINCIPAL:acct:a1');
  });

  it('distinguishes audience + recipient so Board and a principal never collide', () => {
    const board = BreachNotificationDispatcher.dedupeKey('inc', 'BOARD', 'board');
    const principal = BreachNotificationDispatcher.dedupeKey(
      'inc',
      'PRINCIPAL',
      'acct:board',
    );
    expect(board).not.toBe(principal);
  });
});

describe('BreachCohortService.derive', () => {
  it('returns DISTINCT accounts + guests; folds recordings into their meetings', async () => {
    const service = new BreachCohortService(
      stubPrisma({
        recordings: [
          { id: 'rec-1', meetingId: 'm2', organizationId: 'org' },
        ],
        attendance: [
          { organizationId: 'org', meetingId: 'm1', accountId: 'a1', guestIdentityId: null },
          // duplicate account across meetings → deduped
          { organizationId: 'org', meetingId: 'm2', accountId: 'a1', guestIdentityId: null },
          { organizationId: 'org', meetingId: 'm2', accountId: 'a2', guestIdentityId: null },
          { organizationId: 'org', meetingId: 'm1', accountId: null, guestIdentityId: 'g1' },
        ],
        guests: [{ id: 'g1', organizationId: 'org', meetingRef: 'm1', erasedAt: null }],
      }),
    );

    const cohort = await service.derive({
      organizationId: 'org',
      affectedMeetingIds: ['m1'],
      affectedRecordingIds: ['rec-1'], // rec-1 → m2 folds in a2
    });

    expect(new Set(cohort.accountIds)).toEqual(new Set(['a1', 'a2']));
    expect(cohort.accountCount).toBe(2);
    expect(cohort.guestIds).toEqual(['g1']);
    expect(cohort.guestCount).toBe(1);
  });

  it('excludes an erased guest from the cohort (never re-contacted, FR-009)', async () => {
    const service = new BreachCohortService(
      stubPrisma({
        recordings: [],
        attendance: [
          { organizationId: 'org', meetingId: 'm1', accountId: null, guestIdentityId: 'g-erased' },
          { organizationId: 'org', meetingId: 'm1', accountId: 'a1', guestIdentityId: null },
        ],
        guests: [
          { id: 'g-erased', organizationId: 'org', meetingRef: 'm1', erasedAt: new Date() },
        ],
      }),
    );

    const cohort = await service.derive({
      organizationId: 'org',
      affectedMeetingIds: ['m1'],
      affectedRecordingIds: [],
    });

    expect(cohort.accountIds).toEqual(['a1']);
    expect(cohort.guestIds).toEqual([]); // the erased guest is dropped
    expect(cohort.guestCount).toBe(0);
  });

  it('never crosses the org boundary (a foreign-org meeting yields an empty cohort)', async () => {
    const service = new BreachCohortService(
      stubPrisma({
        recordings: [],
        attendance: [
          { organizationId: 'orgB', meetingId: 'm1', accountId: 'a1', guestIdentityId: null },
        ],
        guests: [],
      }),
    );

    const cohort = await service.derive({
      organizationId: 'orgA',
      affectedMeetingIds: ['m1'],
      affectedRecordingIds: [],
    });

    expect(cohort.accountCount).toBe(0);
    expect(cohort.guestCount).toBe(0);
  });
});
