/**
 * T070 — SC-013, FR-015/FR-016: the breakout gateway emitters target the right rooms.
 * breakoutState emits the layout to session:<meetingId> and the membership map ONLY to
 * session:<meetingId>:staff (a non-staff socket never receives the map);
 * breakoutMoved/breakoutClosingWarning emit ONLY to the affected/member identity rooms
 * (a non-member identity room receives nothing — the server-side membership scope);
 * breakoutReturned emits to the identity rooms or the whole room per the null flag;
 * every emit is null-safe when `server` is undefined; payloads are PII-minimal.
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { describe, expect, it, vi } from 'vitest';

import type { TokenService } from '../src/auth/token.service.js';
import type { ApiEnv } from '../src/config/env.js';
import type {
  BreakoutMovedPayload,
  BreakoutStateDelta,
} from '../src/media/dto/session-events.dto.js';
import { MediaGateway } from '../src/media/media.gateway.js';

function gatewayWithMockServer() {
  const emit = vi.fn();
  const to = vi.fn(() => ({ emit }));
  const gw = new MediaGateway(
    {} as PrismaClient,
    { sessionRealtimeEnabled: true } as ApiEnv,
    {} as TokenService,
  );
  (gw as unknown as { server: { to: typeof to } }).server = { to };
  return { gw, to, emit };
}

const stateDelta: BreakoutStateDelta = {
  meetingId: 'mtg-1',
  breakoutSessionId: 'bs-1',
  status: 'OPEN',
  rooms: [{ id: 'r1', name: 'Group A', status: 'OPEN', memberCount: 1 }],
  timer: null,
  membershipMap: [{ participantId: 'p1', roomId: 'r1', role: 'MEMBER' }],
};

const movedPayload: BreakoutMovedPayload = {
  meetingId: 'mtg-1',
  breakoutSessionId: 'bs-1',
  roomId: 'r1',
  roomName: 'Group A',
  role: 'MEMBER',
  reason: 'moved',
};

describe('Breakout gateway emitters (T070, SC-013/FR-015/FR-016)', () => {
  it('breakoutState: layout → session:<meetingId>; membership map → :staff ONLY', () => {
    const { gw, to, emit } = gatewayWithMockServer();
    gw.breakoutState('mtg-1', stateDelta);
    // The public room got the layout WITHOUT the membership map.
    expect(to).toHaveBeenCalledWith('session:mtg-1');
    expect(to).toHaveBeenCalledWith('session:mtg-1:staff');
    const publicCall = emit.mock.calls.find(
      (c) =>
        c[0] === 'session:breakout_state' &&
        (c[1] as BreakoutStateDelta).membershipMap === undefined,
    );
    expect(publicCall).toBeDefined();
    const staffCall = emit.mock.calls.find(
      (c) =>
        c[0] === 'session:breakout_state' &&
        (c[1] as BreakoutStateDelta).membershipMap !== undefined,
    );
    expect(staffCall).toBeDefined();
  });

  it('breakoutState without a membership map emits only to the public room (no staff copy)', () => {
    const { gw, to } = gatewayWithMockServer();
    const { membershipMap, ...noMap } = stateDelta;
    void membershipMap;
    gw.breakoutState('mtg-1', noMap);
    expect(to).toHaveBeenCalledWith('session:mtg-1');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1:staff');
  });

  it('breakoutMoved emits ONLY to the affected identity rooms (a non-member gets nothing)', () => {
    const { gw, to } = gatewayWithMockServer();
    gw.breakoutMoved('mtg-1', ['acct:moved'], movedPayload);
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:moved');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1:id:acct:other');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('breakoutClosingWarning emits ONLY to the member identity rooms', () => {
    const { gw, to } = gatewayWithMockServer();
    gw.breakoutClosingWarning('mtg-1', ['acct:m1', 'guest:g1'], {
      meetingId: 'mtg-1',
      breakoutSessionId: 'bs-1',
      endsAt: new Date().toISOString(),
      graceSec: 60,
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:m1');
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:guest:g1');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('breakoutReturned: null keys → whole room; a list → those identity rooms', () => {
    const { gw, to } = gatewayWithMockServer();
    gw.breakoutReturned('mtg-1', null, {
      meetingId: 'mtg-1',
      breakoutSessionId: 'bs-1',
      reason: 'host_return_all',
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.breakoutReturned('mtg-1', ['acct:r1'], {
      meetingId: 'mtg-1',
      breakoutSessionId: 'bs-1',
      reason: 'timer_expired',
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:r1');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('every breakout emit is null-safe when `server` is undefined', () => {
    const gw = new MediaGateway(
      {} as PrismaClient,
      { sessionRealtimeEnabled: false } as ApiEnv,
      {} as TokenService,
    );
    expect(() => {
      gw.breakoutState('m', stateDelta);
      gw.breakoutMoved('m', ['acct:1'], movedPayload);
      gw.breakoutClosingWarning('m', ['acct:1'], {
        meetingId: 'm',
        breakoutSessionId: 'bs',
        endsAt: new Date().toISOString(),
        graceSec: 60,
      });
      gw.breakoutReturned('m', null, {
        meetingId: 'm',
        breakoutSessionId: 'bs',
        reason: 'parent_ended',
      });
    }).not.toThrow();
  });
});
