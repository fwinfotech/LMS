/**
 * T022 — US6 CRITICAL PATH (SC-009): admission-gated, role-scoped media access.
 * A media credential is minted ONLY for an ADMITTED LobbyArrival (default-deny);
 * a never-admitted identity is refused NOT_ADMITTED (recorded media.access_refused),
 * an admitted participant gets a short-lived role-scoped credential + a
 * ParticipantMediaState row (CONNECTING) + media.credential_issued (no token in
 * the payload); an expired credential re-verifies admission on a fresh mint.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedParticipant,
  mintMediaToken,
  renewMediaToken,
  waitingParticipant,
} from './media-helpers.js';

describe('US6 admission-gated media access (T022, SC-009)', () => {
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

  it('US6-AS1: a non-admitted identity → 403 NOT_ADMITTED, no token, no row, recorded', async () => {
    const { meeting, sessionToken } = await waitingParticipant(
      h,
      org,
      org.owner.accessToken,
    );
    const res = await mintMediaToken(h, sessionToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('NOT_ADMITTED');
    expect(res.body['mediaToken']).toBeUndefined();

    // No ParticipantMediaState row was created for this meeting.
    const rows = await h.prisma.participantMediaState.findMany({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(rows).toHaveLength(0);

    const refused = await findAuditEvents(h, {
      action: 'media.access_refused',
      targetId: meeting.id,
    });
    expect(refused.length).toBeGreaterThanOrEqual(1);
    expect(refused[0]?.newValue).toMatchObject({ reason: 'not_admitted' });
  });

  it('US6-AS2/AS5: an admitted participant → 201 short-lived role-scoped credential + CONNECTING row + audit (no token in payload)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Asha Client',
    );
    const res = await mintMediaToken(h, sessionToken, 'Chrome on Pixel');
    expect(res.status).toBe(201);
    expect(typeof res.body['mediaToken']).toBe('string');
    expect((res.body['mediaToken'] as string).split('.').length).toBe(3); // a real JWT
    expect(res.body['roomName']).toContain(`mtg_${meeting.id}`);
    expect(res.body['participantRole']).toBe('PARTICIPANT');
    expect(res.body['capabilities']).toMatchObject({
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    expect(res.body['serverUrl']).toBeNull(); // dev/test — no live server
    expect(res.body['mode']).toBe('CONSULTATION');
    const expiresAt = new Date(res.body['expiresAt'] as string).getTime();
    const expectedApprox = Date.now() + 300_000;
    expect(Math.abs(expiresAt - expectedApprox)).toBeLessThan(30_000);

    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Asha Client' },
    });
    expect(row.connectionState).toBe('CONNECTING');
    // US6-AS5: attributable to the resolved identity (guest:<id>) + display name.
    expect(row.resolvedIdentityKey.startsWith('guest:')).toBe(true);
    expect(row.guestIdentityId).not.toBeNull();
    expect(row.credentialIssuedAt).not.toBeNull();
    expect(row.credentialExpiresAt).not.toBeNull();

    const issued = await findAuditEvents(h, {
      action: 'media.credential_issued',
      targetId: row.mediaSessionId,
    });
    expect(issued.length).toBeGreaterThanOrEqual(1);
    expect(issued[0]?.newValue).toMatchObject({ participantRole: 'PARTICIPANT' });
    // The token must NEVER appear in any audit payload.
    expect(JSON.stringify(issued[0])).not.toContain(res.body['mediaToken']);
  });

  it('the mint is idempotent for a still-admitted caller (re-mint updates, never duplicates)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Repeat Client',
    );
    await mintMediaToken(h, sessionToken);
    await mintMediaToken(h, sessionToken);
    const rows = await h.prisma.participantMediaState.findMany({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(rows).toHaveLength(1); // one live presence per identity (FR-027)
  });

  it('US6-AS4: renewal re-verifies entitlement — a connected participant re-mints with a fresh TTL', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Renew Client',
    );
    const mint = await mintMediaToken(h, sessionToken);
    expect(mint.status).toBe(201);
    // Promote to CONNECTED so renewal is allowed.
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    await h.prisma.participantMediaState.update({
      where: { id: row.id },
      data: { connectionState: 'CONNECTED' },
    });
    const renew = await renewMediaToken(h, sessionToken);
    expect(renew.status).toBe(200);
    expect(typeof renew.body['mediaToken']).toBe('string');
  });

  it('US6-AS4: renewal of a no-longer-connected participant → 409 INVALID_MEDIA_STATE', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Gone Client',
    );
    await mintMediaToken(h, sessionToken);
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    await h.prisma.participantMediaState.update({
      where: { id: row.id },
      data: { connectionState: 'DISCONNECTED' },
    });
    const renew = await renewMediaToken(h, sessionToken);
    expect(renew.status).toBe(409);
    expect(renew.body['code']).toBe('INVALID_MEDIA_STATE');
  });

  it('an invalid/garbage session token → 403 INVALID_TOKEN', async () => {
    const res = await mintMediaToken(h, 'not-a-real-token');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('INVALID_TOKEN');
  });
});
