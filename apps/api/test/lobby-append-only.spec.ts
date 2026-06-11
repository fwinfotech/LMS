/**
 * T052 — US7 (SC-010, FR-030): append-only audit + chronological reconstruction.
 * After a sequence of admission events an authorized read reconstructs the
 * meeting's access history in chronological order; there is NO application path
 * to update or delete a lobby.* AuditEvent (the append-only guarantee; storage
 * hardening is feature 009). Reuses the 001/002 append-only idiom (the
 * repository exposes create + read only).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditEventsRepository } from '../src/audit/audit-events.repository.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';

describe('Lobby append-only audit (T052, SC-010/FR-030)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US7-AS2: lobby events reconstruct the meeting access history in chronological order', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const base = arrivalsBase(org, meeting.id);
    const s1 = await participantSession(h, meeting, 'Chrono A');
    const a1 = (await beginArrival(h, s1)).body['arrival'] as { id: string };
    await api(h, 'POST', `${base}/arrivals/${a1.id}/admit`, { token: org.owner.accessToken });
    const s2 = await participantSession(h, meeting, 'Chrono B');
    const a2 = (await beginArrival(h, s2)).body['arrival'] as { id: string };
    await api(h, 'POST', `${base}/arrivals/${a2.id}/deny`, { token: org.owner.accessToken });

    const history = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: { startsWith: 'lobby.' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.length).toBeGreaterThanOrEqual(4);
    // Chronological order: each createdAt >= the previous.
    for (let i = 1; i < history.length; i += 1) {
      const prev = history[i - 1]?.createdAt.getTime() ?? 0;
      const cur = history[i]?.createdAt.getTime() ?? 0;
      expect(cur).toBeGreaterThanOrEqual(prev);
    }
  });

  it('US7-AS3: the audit repository exposes NO update/delete path for lobby events (append-only)', async () => {
    const repo = h.app.get(AuditEventsRepository);
    const repoObj = repo as unknown as Record<string, unknown>;
    // The repository is create + read ONLY — no mutation surface exists.
    expect(typeof repoObj['create']).toBe('function');
    expect(typeof repoObj['findByTarget']).toBe('function');
    expect(repoObj['update']).toBeUndefined();
    expect(repoObj['delete']).toBeUndefined();
    expect(repoObj['deleteMany']).toBeUndefined();
    expect(repoObj['updateMany']).toBeUndefined();
  });
});
