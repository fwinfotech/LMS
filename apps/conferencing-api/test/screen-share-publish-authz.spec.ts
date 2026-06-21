/**
 * T032 — US2 (CRITICAL PATH, SC-002, FR-006): control-plane publish authorization.
 * The BASE 004 media credential carries NO screen-share publish capability; only an
 * authorized POST /share/start mints a credential WITH it (assert the augmented
 * grant differs). An UNAUTHORIZED identity's start gets NO grant at all (403
 * SHARE_NOT_PERMITTED, recorded) — a client holding a base credential cannot publish
 * a share track because the control plane never granted it (the bypass is refused at
 * the authorization layer, not the UI). A host/granted participant gets the augmented
 * credential.
 */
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
  connectedHost,
  grantSharePermission,
  joinParticipant,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
  startShare,
} from './media-helpers.js';

function jwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}
function publishSources(token: string): string[] {
  const video = (jwtPayload(token)['video'] ?? {}) as Record<string, unknown>;
  const sources = video['canPublishSources'];
  return Array.isArray(sources) ? (sources as string[]) : [];
}

describe('Control-plane share publish authorization (T032, SC-002)', () => {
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

  it('the BASE media credential carries NO screen-share publish; the augmented start credential does', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);

    // Base credential from POST /session/media-token (re-mint).
    const base = await mintMediaToken(h, hostToken);
    expect(base.status).toBe(201);
    const baseToken = base.body['mediaToken'] as string;
    expect(publishSources(baseToken)).not.toContain('screen_share');
    expect(publishSources(baseToken)).toContain('camera');

    // Augmented credential from an authorized share-start.
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    expect(start.status).toBe(201);
    const augmented = start.body['mediaToken'] as string;
    expect(publishSources(augmented)).toContain('screen_share');
    // The two credentials differ in their publishable sources (the bypass is closed).
    expect(publishSources(augmented)).not.toEqual(publishSources(baseToken));
  });

  it('an unauthorized identity gets NO grant — 403 SHARE_NOT_PERMITTED, recorded (publish-bypass refused)', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Unauthorized');
    // A base credential exists (they joined the media plane) but the control plane
    // never granted screen-share publish — start is refused at the authz layer.
    const start = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(start.status).toBe(403);
    expect(start.body['code']).toBe('SHARE_NOT_PERMITTED');
    expect(start.body['mediaToken']).toBeUndefined(); // no augmented credential issued

    const denied = await findAuditEvents(h, {
      action: 'screen_share.start_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('a granted participant by contrast yields the augmented credential', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Granted');
    await grantSharePermission(h, hostToken, meeting.id, participant.participantId);
    const start = await startShare(h, participant.sessionToken, meeting.id, 'WINDOW');
    expect(start.status).toBe(201);
    expect(publishSources(start.body['mediaToken'] as string)).toContain('screen_share');
  });
});
