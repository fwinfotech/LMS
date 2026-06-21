/**
 * T073 — gateway unit test (R8) against the gateway's DB-/token-authoritative
 * handshake resolution (no live socket). The three token classes resolve to the
 * right principals: meeting_host → host for that meeting; guest_session →
 * participant scoped to their meeting; member access token with session:read →
 * staff observer (re-checked on subscribe). A failed verify or a member without
 * session:read resolves to null (disconnect/default-deny), and the push methods
 * are null-guarded so a stray call never throws when no server is bound.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TokenService } from '../src/auth/token.service.js';
import { API_ENV } from '../src/config/env.js';
import { PRISMA } from '../src/database/database.module.js';
import { MediaGateway } from '../src/media/media.gateway.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import {
  admittedHost,
  admittedParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('Session gateway handshake + push (T073)', () => {
  let h: Harness;
  let org: TestOrg;
  let gateway: MediaGateway;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
    // SESSION_REALTIME_ENABLED=false in tests ⇒ the gateway is not a DI provider
    // (no socket.io server attaches). The handshake resolution is pure logic, so
    // we construct the gateway directly with its dependencies to unit-test it
    // (no live socket — R8).
    gateway = new MediaGateway(h.app.get(PRISMA), h.app.get(API_ENV), h.app.get(TokenService));
  });

  afterAll(async () => {
    await h.close();
  });

  it('a meeting_host token resolves to the host (staff) principal for that meeting', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const principal = await gateway.resolve(hostToken);
    expect(principal?.kind).toBe('host');
    expect(principal?.staff).toBe(true);
    expect(principal?.meetingId).toBe(meeting.id);
  });

  it('a guest_session token resolves to a participant scoped to their meeting (not staff)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'GwClient',
    );
    const principal = await gateway.resolve(sessionToken);
    expect(principal?.kind).toBe('guest');
    expect(principal?.staff).toBe(false);
    expect(principal?.meetingId).toBe(meeting.id);
  });

  it('a member access token connects but joins no room until session:subscribe', async () => {
    const principal = await gateway.resolve(org.owner.accessToken);
    expect(principal?.kind).toBe('member');
    expect(principal?.meetingId).toBe('');
    expect(principal?.staff).toBe(false);
  });

  it('resolveMemberForMeeting: an owner with session:read → staff for their org meeting', async () => {
    const { meeting } = await admittedHost(h, org, org.owner.accessToken);
    const scoped = await gateway.resolveMemberForMeeting(org.owner.accessToken, meeting.id);
    expect(scoped?.staff).toBe(true);
    expect(scoped?.meetingId).toBe(meeting.id);
  });

  it('resolveMemberForMeeting: a PARTICIPANT member (no session:read) → null (default-deny)', async () => {
    const { meeting } = await admittedHost(h, org, org.owner.accessToken);
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const scoped = await gateway.resolveMemberForMeeting(participant.accessToken, meeting.id);
    expect(scoped).toBeNull();
  });

  it('resolveMemberForMeeting: an ASSISTANT (no session:read) → null (default-deny)', async () => {
    const { meeting } = await admittedHost(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const scoped = await gateway.resolveMemberForMeeting(assistant.accessToken, meeting.id);
    expect(scoped).toBeNull();
  });

  it('a bad token resolves to null (disconnect)', async () => {
    expect(await gateway.resolve('garbage')).toBeNull();
  });

  it('the push methods are safe to call with no server bound (degrade to no-op)', () => {
    expect(() => gateway.participantLeft('m', 'p')).not.toThrow();
    expect(() => gateway.rosterReconciled('m', ['p'])).not.toThrow();
    expect(() =>
      gateway.modeChanged('m', {
        meetingId: 'm',
        mode: 'CONSULTATION',
        previousMode: 'CLASS',
        changedByActor: 'host:x',
        changedAt: new Date().toISOString(),
        correlationId: 'c',
      }),
    ).not.toThrow();
  });
});
