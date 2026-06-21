/**
 * T031 — US2 (CRITICAL PATH, SC-002/SC-003, FR-005/FR-007/FR-008/FR-009): host
 * controls who may share, default-deny blocks an unauthorized start (recorded),
 * grant lets them share, revoke stops them (and a clearly-revoked in-progress
 * share), host stop-any wins, policy change is recorded and re-gates, the template
 * default applies, and a non-host host-action → 403 SHARE_PERMISSION_DENIED
 * (recorded).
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
  RecordingSessionRealtimeAdapter,
  revokeSharePermission,
  setSharePolicy,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('US2 share permission control (T031, SC-002/SC-003)', () => {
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

  it('US2-AS1: default-deny — unauthorized start → 403 SHARE_NOT_PERMITTED, no grant, recorded', async () => {
    const { meeting } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Blocked');
    const res = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('SHARE_NOT_PERMITTED');
    const denied = await findAuditEvents(h, {
      action: 'screen_share.start_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US2-AS2: host grant → ScreenShareGrant + audit, the participant can then share', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'To Grant');
    const grant = await grantSharePermission(h, hostToken, meeting.id, participant.participantId);
    expect(grant.status).toBe(200);
    expect(grant.body['participantId']).toBe(participant.participantId);

    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    const row = await h.prisma.screenShareGrant.findFirstOrThrow({
      where: { screenShareStateId: state.id, participantId: participant.participantId },
    });
    expect(row.revokedAt).toBeNull();
    const granted = await findAuditEvents(h, {
      action: 'screen_share.permission_granted',
      targetId: participant.participantId,
    });
    expect(granted.length).toBeGreaterThanOrEqual(1);

    const share = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(share.status).toBe(201);
  });

  it('US2-AS3: revoke → revokedAt + audit + the participant cannot share; an in-progress share is stopped', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'To Revoke');
    await grantSharePermission(h, hostToken, meeting.id, participant.participantId);
    const share = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    const shareEventId = share.body['shareEventId'] as string;

    const revoke = await revokeSharePermission(h, hostToken, meeting.id, participant.participantId);
    expect(revoke.status).toBe(200);
    expect(revoke.body['revokedAt']).not.toBeNull();

    // The clearly-revoked in-progress share is stopped (endReason permission_revoked).
    const ended = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(ended.endedAt).not.toBeNull();
    expect(ended.endReason).toBe('permission_revoked');

    const revoked = await findAuditEvents(h, {
      action: 'screen_share.permission_revoked',
      targetId: participant.participantId,
    });
    expect(revoked.length).toBeGreaterThanOrEqual(1);

    // The participant can no longer start.
    const blocked = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(blocked.status).toBe(403);
  });

  it('US2-AS4: host stop-any wins — host stops a participant share (host override)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Host Stop Target');
    await grantSharePermission(h, hostToken, meeting.id, participant.participantId);
    const share = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    const shareEventId = share.body['shareEventId'] as string;

    const stop = await stopShare(h, hostToken, meeting.id, shareEventId);
    expect(stop.status).toBe(204);
    const ended = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(ended.endedAt).not.toBeNull();
    expect(ended.endReason).toBe('host_stopped');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const audited = await findAuditEvents(h, {
      action: 'screen_share.stopped',
      targetId: session.id,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
  });

  it('US2-AS5: policy change to ALL_PARTICIPANTS recorded (before/after); a participant can then share; HOST_ONLY re-gates', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Policy Participant');

    const toAll = await setSharePolicy(h, hostToken, meeting.id, 'ALL_PARTICIPANTS');
    expect(toAll.status).toBe(200);
    expect(toAll.body['permissionMode']).toBe('ALL_PARTICIPANTS');
    expect(toAll.body['previousPermissionMode']).toBe('HOST_ONLY');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const policyEvents = await findAuditEvents(h, {
      action: 'screen_share.policy_changed',
      targetId: session.id,
    });
    expect(policyEvents.length).toBeGreaterThanOrEqual(1);
    expect((policyEvents[0]!.newValue as Record<string, unknown>)['permissionMode']).toBe(
      'ALL_PARTICIPANTS',
    );

    // The participant can now share.
    const share = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(share.status).toBe(201);
    await stopShare(h, participant.sessionToken, meeting.id);

    // Switch back to HOST_ONLY → default-deny re-applies.
    await setSharePolicy(h, hostToken, meeting.id, 'HOST_ONLY');
    const blocked = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(blocked.status).toBe(403);
  });

  it('US2-AS6: the safe HOST_ONLY template default applies; a non-host policy/grant/revoke → 403 + recorded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Non Host Actor');

    // With no template override the safe HOST_ONLY applies.
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    expect(start.status).toBe(201);
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.permissionMode).toBe('HOST_ONLY');
    await stopShare(h, hostToken, meeting.id);

    // A non-host attempting host-only actions → 403 SHARE_PERMISSION_DENIED + recorded.
    const policy = await setSharePolicy(
      h,
      participant.sessionToken,
      meeting.id,
      'ALL_PARTICIPANTS',
    );
    expect(policy.status).toBe(403);
    expect(policy.body['code']).toBe('SHARE_PERMISSION_DENIED');
    const grant = await grantSharePermission(
      h,
      participant.sessionToken,
      meeting.id,
      participant.participantId,
    );
    expect(grant.status).toBe(403);
    const revoke = await revokeSharePermission(
      h,
      participant.sessionToken,
      meeting.id,
      participant.participantId,
    );
    expect(revoke.status).toBe(403);

    const denied = await findAuditEvents(h, {
      action: 'screen_share.permission_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });
});
