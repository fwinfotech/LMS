/**
 * T068 — SC-013: the chat gateway emitters target the right rooms —
 * chatMessage/chatAnnouncement/chatState/chatDeleted(room) → session:<meetingId>;
 * chatPrivate → the sender's + recipients' identity rooms ONLY (a non-party
 * identity room receives nothing — the server-side private scope, SC-005);
 * chatDeleted for a PRIVATE → the identity rooms only; every emit is null-safe when
 * `server` is undefined (the recording-adapter unit path). Payloads are PII-minimal.
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { describe, expect, it, vi } from 'vitest';

import type { TokenService } from '../src/auth/token.service.js';
import type { ApiEnv } from '../src/config/env.js';
import type { ChatMessagePayload } from '../src/media/dto/session-events.dto.js';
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

const roomPayload: ChatMessagePayload = {
  id: 'm1',
  scope: 'ROOM',
  author: { resolvedIdentityKey: 'acct:1', displayName: 'Practitioner', role: 'HOST' },
  body: 'hello',
  fileRef: null,
  recipients: null,
  createdAt: new Date().toISOString(),
  correlationId: 'c1',
};

describe('Chat gateway emitters (T068, SC-013)', () => {
  it('chatMessage/chatAnnouncement/chatState/chatDeleted(room) emit to session:<meetingId>', () => {
    const { gw, to } = gatewayWithMockServer();
    const m = 'mtg-1';

    gw.chatMessage(m, roomPayload);
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.chatAnnouncement(m, { ...roomPayload, scope: 'ANNOUNCEMENT' });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.chatState(m, {
      meetingId: m,
      announceMode: 'HOST_ONLY',
      allowHostParticipantPrivate: false,
      allowAssistantParticipantPrivate: false,
      pinnedMessageId: null,
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1');

    to.mockClear();
    gw.chatDeleted(m, null, {
      messageId: 'm1',
      state: 'TOMBSTONED',
      scope: 'ROOM',
      deletedByActor: 'acct:1',
      deletedAt: new Date().toISOString(),
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1');
  });

  it('chatPrivate emits ONLY to the sender + recipient identity rooms (a non-party gets nothing)', () => {
    const { gw, to } = gatewayWithMockServer();
    const m = 'mtg-1';
    gw.chatPrivate(m, ['acct:host', 'acct:assistant'], {
      ...roomPayload,
      scope: 'PRIVATE',
      recipients: [
        { resolvedIdentityKey: 'acct:host', role: 'HOST' },
        { resolvedIdentityKey: 'acct:assistant', role: 'ASSISTANT' },
      ],
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:host');
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:assistant');
    // A non-party identity room and the broadcast room receive nothing.
    expect(to).not.toHaveBeenCalledWith('session:mtg-1:id:acct:bystander');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('chatDeleted for a PRIVATE emits to the identity rooms only (not the whole room)', () => {
    const { gw, to } = gatewayWithMockServer();
    const m = 'mtg-1';
    gw.chatDeleted(m, ['acct:host', 'acct:assistant'], {
      messageId: 'm1',
      state: 'TOMBSTONED',
      scope: 'PRIVATE',
      deletedByActor: 'acct:host',
      deletedAt: new Date().toISOString(),
    });
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:host');
    expect(to).toHaveBeenCalledWith('session:mtg-1:id:acct:assistant');
    expect(to).not.toHaveBeenCalledWith('session:mtg-1');
  });

  it('every chat emit is null-safe when the server is undefined (recording-adapter path)', () => {
    const gw = new MediaGateway(
      {} as PrismaClient,
      { sessionRealtimeEnabled: true } as ApiEnv,
      {} as TokenService,
    );
    expect(() => gw.chatMessage('m', roomPayload)).not.toThrow();
    expect(() => gw.chatAnnouncement('m', roomPayload)).not.toThrow();
    expect(() => gw.chatPrivate('m', ['acct:1'], roomPayload)).not.toThrow();
    expect(() =>
      gw.chatState('m', {
        meetingId: 'm',
        announceMode: 'HOST_ONLY',
        allowHostParticipantPrivate: false,
        allowAssistantParticipantPrivate: false,
        pinnedMessageId: null,
      }),
    ).not.toThrow();
    expect(() =>
      gw.chatDeleted('m', null, {
        messageId: 'm1',
        state: 'TOMBSTONED',
        scope: 'ROOM',
        deletedByActor: 'acct:1',
        deletedAt: new Date().toISOString(),
      }),
    ).not.toThrow();
  });
});
