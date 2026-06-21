/**
 * T019 — US1 (SC-001/FR-024): GET /session/:meetingId/share returns the
 * authoritative share state — permissionMode, maxConcurrentShares, server-computed
 * canShare (host true; unauthorized participant false), activeShare (null/active),
 * spotlight, recordingActive false, and pendingRequests EMPTY for a non-host
 * (host-only on the wire); mediaSessionId null before the room exists;
 * foreign-org/wrong-meeting → 404; bad token → 403 INVALID_TOKEN.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedHost,
  connectedHost,
  getShare,
  joinParticipant,
} from './media-helpers.js';

describe('US1 share-state read (T019, FR-024)', () => {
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

  it('host read: canShare true, host-only default, no active share, recordingActive false', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await getShare(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['permissionMode']).toBe('HOST_ONLY');
    expect(res.body['maxConcurrentShares']).toBe(1);
    expect(res.body['canShare']).toBe(true);
    expect(res.body['activeShare']).toBeNull();
    expect(res.body['spotlightParticipantId']).toBeNull();
    expect(res.body['recordingActive']).toBe(false);
    expect(res.body['pendingRequests']).toEqual([]);
  });

  it('non-authorized participant: canShare false (default-deny) and pendingRequests empty on the wire', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Plain Viewer');
    const res = await getShare(h, participant.sessionToken, meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['canShare']).toBe(false);
    expect(res.body['pendingRequests']).toEqual([]);
  });

  it('mediaSessionId is null before the room exists', async () => {
    // A host who has NOT joined the media plane has no MediaSession yet.
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const res = await getShare(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['mediaSessionId']).toBeNull();
    expect(res.body['activeShare']).toBeNull();
    // The host can still share (canShare true) once the room is live.
    expect(res.body['canShare']).toBe(true);
  });

  it('a foreign-org/wrong meeting → 404 NOT_FOUND', async () => {
    const { hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await getShare(h, hostToken, '00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('NOT_FOUND');
  });

  it('a bad token → 403 INVALID_TOKEN', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const res = await getShare(h, 'not-a-real-token', meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('INVALID_TOKEN');
  });
});
