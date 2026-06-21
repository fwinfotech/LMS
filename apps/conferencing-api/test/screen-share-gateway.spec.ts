/**
 * T052 — SC-009: the gateway share emitters target the right rooms —
 * shareStarted/shareStopped/shareState → session:<meetingId>; shareRequest →
 * session:<meetingId>:staff ONLY (a participant never receives another's request
 * data, default-deny on the wire); every emit is null-safe when `server` is
 * undefined (the recording-adapter unit path). Payloads are PII-minimal.
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { describe, expect, it, vi } from 'vitest';

import type { TokenService } from '../src/auth/token.service.js';
import type { ApiEnv } from '../src/config/env.js';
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

describe('Screen-share gateway emitters (T052, SC-009)', () => {
  it('shareStarted/shareStopped/shareState emit to the room; shareRequest to the staff room only', () => {
    const { gw, to } = gatewayWithMockServer();
    const m = 'mtg-1';

    gw.shareStarted(m, {
      meetingId: m,
      shareEventId: 'e',
      presenterParticipantId: 'p',
      presenterDisplayName: 'Practitioner',
      contentType: 'SCREEN',
      startedAt: new Date().toISOString(),
      replacedShareEventId: null,
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.shareStopped(m, { shareEventId: 'e', endReason: 'presenter_stopped' });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.shareState(m, {
      meetingId: m,
      permissionMode: 'HOST_ONLY',
      activeShare: null,
      spotlightParticipantId: null,
      recordingActive: false,
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    // The request goes to the STAFF room ONLY (never the participant room).
    to.mockClear();
    gw.shareRequest(m, {
      meetingId: m,
      shareEventId: 'e',
      requesterParticipantId: 'p',
      requesterDisplayName: 'Client',
      requestedAt: new Date().toISOString(),
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1:staff');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('every share emit is null-safe when the server is undefined (recording-adapter path)', () => {
    const gw = new MediaGateway(
      {} as PrismaClient,
      { sessionRealtimeEnabled: true } as ApiEnv,
      {} as TokenService,
    );
    // No server assigned (undefined) — the emitters must not throw.
    expect(() =>
      gw.shareStarted('m', {
        meetingId: 'm',
        shareEventId: 'e',
        presenterParticipantId: 'p',
        presenterDisplayName: 'X',
        contentType: 'SCREEN',
        startedAt: new Date().toISOString(),
        replacedShareEventId: null,
      }),
    ).not.toThrow();
    expect(() => gw.shareStopped('m', { shareEventId: 'e', endReason: 'x' })).not.toThrow();
    expect(() =>
      gw.shareState('m', {
        meetingId: 'm',
        permissionMode: 'HOST_ONLY',
        activeShare: null,
        spotlightParticipantId: null,
        recordingActive: false,
      }),
    ).not.toThrow();
    expect(() =>
      gw.shareRequest('m', {
        meetingId: 'm',
        shareEventId: 'e',
        requesterParticipantId: 'p',
        requesterDisplayName: 'X',
        requestedAt: new Date().toISOString(),
      }),
    ).not.toThrow();
  });
});
