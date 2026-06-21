/**
 * T035 (feature 009 US4) — filter the immutable log (SC-007/SC-013,
 * FR-018/FR-019/FR-030). By actor / guest / session / action / time; combined
 * filters intersect; stable pagination (no dup/gap); tenant-isolated.
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@repo/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { seedRecordedSession } from './audit-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

interface Item { id: string; action: string; sequence: number }

describe('US4 — audit filter (T035)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;
  let sessionRef: string;
  const actorB = randomUUID();

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
    const seeded = await seedRecordedSession(prisma, org);
    sessionRef = seeded.sessionRef;

    // owner-actor events
    for (let i = 0; i < 3; i += 1) {
      await recorder.record({
        organizationId: org.orgId,
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        action: 'recording.viewed',
        targetType: 'Recording',
        targetId: seeded.recordingId,
        correlationId: randomUUID(),
      });
    }
    // a session-targeted event (MediaSession target = sessionRef)
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'recording.started',
      targetType: 'MediaSession',
      targetId: sessionRef,
      correlationId: randomUUID(),
    });
    // a guest-actor event (the actorGuestId need not resolve to a row — the
    // explorer renders a guest without a name gracefully; the filter keys on it)
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'GUEST',
      actorGuestId: actorB,
      action: 'recording.viewed',
      targetType: 'Recording',
      targetId: seeded.recordingId,
      correlationId: randomUUID(),
    });
  });

  afterAll(async () => {
    await h.close();
  });

  async function list(query: string): Promise<Item[]> {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/events${query}`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    return res.body['items'] as Item[];
  }

  it('US4-AS1: filter by actorAccountId → only that actor', async () => {
    const items = await list(`?actorAccountId=${org.owner.accountId}`);
    expect(items.length).toBeGreaterThan(0);
    // none of these are the guest-only event
    const guestEvent = await list(`?actorGuestId=${actorB}`);
    expect(guestEvent.length).toBe(1);
    const ownerIds = new Set(items.map((i) => i.id));
    expect(ownerIds.has(guestEvent[0]!.id)).toBe(false);
  });

  it('US4-AS2: filter by sessionRef → that session\'s events, including the MediaSession-targeted one', async () => {
    const items = await list(`?sessionRef=${sessionRef}`);
    expect(items.some((i) => i.action === 'recording.started')).toBe(true);
  });

  it('US4-AS3: filter by action + combined filters intersect', async () => {
    const byAction = await list(`?action=recording.started`);
    expect(byAction.every((i) => i.action === 'recording.started')).toBe(true);
    // intersect action + session
    const intersect = await list(`?action=recording.started&sessionRef=${sessionRef}`);
    expect(intersect.every((i) => i.action === 'recording.started')).toBe(true);
    expect(intersect.length).toBeGreaterThan(0);
  });

  it('US4-AS4: a large result paginates with no duplicates/gaps', async () => {
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await api(
        h,
        'GET',
        `/orgs/${org.orgId}/audit/events?limit=2${cursor !== null ? `&cursor=${cursor}` : ''}`,
        { token: org.owner.accessToken },
      );
      const items = res.body['items'] as Item[];
      for (const it of items) {
        expect(seen.has(it.id), `duplicate ${it.id}`).toBe(false);
        seen.add(it.id);
      }
      cursor = res.body['nextCursor'] as string | null;
      pages += 1;
    } while (cursor !== null && pages < 50);
    expect(seen.size).toBeGreaterThan(2);
  });

  it('US4-AS6: another org receives none of these events', async () => {
    const other = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${other.orgId}/audit/events?sessionRef=${sessionRef}`,
      { token: other.owner.accessToken },
    );
    expect(res.status).toBe(200);
    expect((res.body['items'] as unknown[]).length).toBe(0);
  });
});
