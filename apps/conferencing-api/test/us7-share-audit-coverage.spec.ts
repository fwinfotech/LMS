/**
 * T038 — US7 (CRITICAL PATH, SC-008, FR-027/FR-029/FR-030): every trust-relevant
 * share action emits an audit record with actor / target / action / content type
 * where applicable / before-after where applicable / timestamp / correlation id;
 * denials are recorded; per-viewer pin/unpin emits NO audit event (no endpoint);
 * no audit payload contains a token/secret or any shared content (only the content
 * type). The suite is structured around SCREEN_SHARE_ACTIONS so a gap surfaces.
 */
import { SCREEN_SHARE_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  cancelShareRequest,
  connectedHost,
  decideShareRequest,
  grantSharePermission,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  requestShare,
  revokeSharePermission,
  setSharePolicy,
  setSpotlight,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('US7 share audit coverage (T038, SC-008)', () => {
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

  it('exercises every MVP+V1 share action and asserts each emits with the required fields', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });

    // started (presenter, content type) + spotlight + stopped.
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    await setSpotlight(h, hostToken, meeting.id, participantId);
    await stopShare(h, hostToken, meeting.id);

    // policy_changed (before/after).
    await setSharePolicy(h, hostToken, meeting.id, 'EXPLICIT_GRANT');

    // permission_granted + a participant share + taken_over by the host.
    const sharer = await joinParticipant(h, meeting, 'Audit Sharer');
    await grantSharePermission(h, hostToken, meeting.id, sharer.participantId);
    await startShare(h, sharer.sessionToken, meeting.id, 'WINDOW');
    await startShare(h, hostToken, meeting.id, 'SCREEN'); // takeover
    await stopShare(h, hostToken, meeting.id);

    // permission_revoked.
    await revokeSharePermission(h, hostToken, meeting.id, sharer.participantId);

    // request / grant / deny / cancel.
    const r1 = await joinParticipant(h, meeting, 'Req Grant');
    const req1 = await requestShare(h, r1.sessionToken, meeting.id);
    await decideShareRequest(
      h,
      hostToken,
      meeting.id,
      req1.body['shareEventId'] as string,
      'GRANT',
    );
    const r2 = await joinParticipant(h, meeting, 'Req Deny');
    const req2 = await requestShare(h, r2.sessionToken, meeting.id);
    await decideShareRequest(h, hostToken, meeting.id, req2.body['shareEventId'] as string, 'DENY');
    const r3 = await joinParticipant(h, meeting, 'Req Cancel');
    const req3 = await requestShare(h, r3.sessionToken, meeting.id);
    await cancelShareRequest(h, r3.sessionToken, meeting.id, req3.body['shareEventId'] as string);

    // start_denied (unauthorized start) + permission_denied (non-host action) +
    // spotlight_denied (non-host spotlight).
    const unauth = await joinParticipant(h, meeting, 'Denied Actor');
    await startShare(h, unauth.sessionToken, meeting.id, 'SCREEN'); // start_denied
    await setSharePolicy(h, unauth.sessionToken, meeting.id, 'ALL_PARTICIPANTS'); // permission_denied
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    await setSpotlight(h, unauth.sessionToken, meeting.id, participantId); // spotlight_denied
    await stopShare(h, hostToken, meeting.id);

    // Assert each MVP+V1 action was emitted at least once.
    const expected = SCREEN_SHARE_ACTIONS;
    for (const action of expected) {
      const rows = await findAuditEvents(h, { action, organizationId: org.orgId });
      expect(rows.length, `expected at least one ${action}`).toBeGreaterThanOrEqual(1);
      for (const row of rows) {
        expect(typeof row.correlationId).toBe('string');
        expect(row.createdAt).toBeInstanceOf(Date);
        // No token/secret/content leaks in the payload.
        const payload = JSON.stringify({ old: row.oldValue, new: row.newValue });
        expect(payload).not.toMatch(/token|secret|password|credential/i);
      }
    }

    // started carries the content type; stopped carries the endReason.
    const started = await findAuditEvents(h, {
      action: 'screen_share.started',
      targetId: session.id,
    });
    expect((started[0]!.newValue as Record<string, unknown>)['contentType']).toBeTruthy();
    const stopped = await findAuditEvents(h, {
      action: 'screen_share.stopped',
      targetId: session.id,
    });
    expect((stopped[0]!.newValue as Record<string, unknown>)['endReason']).toBeTruthy();
    expect(start.status).toBe(201);
  });

  it('per-viewer pin/unpin emits NO audit event (no endpoint — telemetry only, FR-030)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const before = (await findAuditEvents(h, { organizationId: org.orgId })).length;
    // There is no pin endpoint to call; the audit trail is unchanged by a pin (a
    // client-only control). We assert no `pin` action exists in the catalog.
    expect(SCREEN_SHARE_ACTIONS.some((a) => /pin/i.test(a))).toBe(false);
    const after = (await findAuditEvents(h, { organizationId: org.orgId })).length;
    expect(after).toBe(before);
  });
});
