/**
 * T058 — (SC-001, FR-002/FR-003): the recording gateway emitter. recordingState
 * emits the `recording_state` event to session:<meetingId> (the same room the
 * 004–007 deltas use), carrying recordingActive/activeRecordingId/consentNoticeKey/at
 * and NO media/content/token; every emit is null-safe when `server` is undefined;
 * the indicator rides the /session channel (no second namespace).
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { describe, expect, it, vi } from 'vitest';

import type { TokenService } from '../src/auth/token.service.js';
import type { ApiEnv } from '../src/config/env.js';
import type { RecordingStateDelta } from '../src/media/dto/session-events.dto.js';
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

const onDelta: RecordingStateDelta = {
  meetingId: 'mtg-1',
  recordingActive: true,
  activeRecordingId: 'rec-1',
  consentNoticeKey: 'session.recording.consent.generic',
  at: new Date().toISOString(),
};

describe('Recording gateway emitter (T058, SC-001/FR-002)', () => {
  it('recordingState emits recording_state to session:<meetingId>', () => {
    const { gw, to, emit } = gatewayWithMockServer();
    gw.recordingState('mtg-1', onDelta);
    expect(to).toHaveBeenCalledWith('session:mtg-1');
    const call = emit.mock.calls.find((c) => c[0] === 'recording_state');
    expect(call).toBeDefined();
    const payload = call?.[1] as RecordingStateDelta;
    expect(payload.recordingActive).toBe(true);
    expect(payload.activeRecordingId).toBe('rec-1');
  });

  it('the frame carries NO media/content/token (only the room-level recording state)', () => {
    const { gw, emit } = gatewayWithMockServer();
    gw.recordingState('mtg-1', onDelta);
    const payload = emit.mock.calls.find((c) => c[0] === 'recording_state')?.[1] as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).sort()).toEqual(
      ['activeRecordingId', 'at', 'consentNoticeKey', 'meetingId', 'recordingActive'].sort(),
    );
    expect(JSON.stringify(payload)).not.toMatch(/token|media|bytes|storageKey/i);
  });

  it('a clear emits recordingActive:false to the room', () => {
    const { gw, emit } = gatewayWithMockServer();
    gw.recordingState('mtg-1', { ...onDelta, recordingActive: false, activeRecordingId: null });
    const payload = emit.mock.calls.find(
      (c) => c[0] === 'recording_state',
    )?.[1] as RecordingStateDelta;
    expect(payload.recordingActive).toBe(false);
    expect(payload.activeRecordingId).toBeNull();
  });

  it('the emit is null-safe when `server` is undefined (REST plane authoritative)', () => {
    const gw = new MediaGateway(
      {} as PrismaClient,
      { sessionRealtimeEnabled: true } as ApiEnv,
      {} as TokenService,
    );
    expect(() => gw.recordingState('mtg-1', onDelta)).not.toThrow();
  });
});
