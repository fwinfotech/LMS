import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * T078 — session socket-hook spec (SC-002). A simulated delta fixture triggers a
 * TanStack Query cache invalidation so the room/roster refetch; disabling the
 * socket falls back to the REST poll. Via a fake socket (no live socket).
 */

type Handler = (...args: unknown[]) => void;
const handlers = new Map<string, Handler>();
const emitted: { event: string; body: unknown }[] = [];
const fakeSocket = {
  on: (event: string, cb: Handler) => {
    handlers.set(event, cb);
  },
  emit: (event: string, body: unknown) => {
    emitted.push({ event, body });
  },
  removeAllListeners: () => handlers.clear(),
  disconnect: () => undefined,
  connected: true,
};

vi.mock('socket.io-client', () => ({
  io: () => fakeSocket,
}));

afterEach(() => {
  handlers.clear();
  emitted.length = 0;
  vi.clearAllMocks();
});

function wrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

it('subscribes on connect and invalidates the room cache on a delta (SC-002)', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );

  // Simulate the socket connecting → it subscribes to the meeting room.
  handlers.get('connect')?.();
  expect(emitted.some((e) => e.event === 'session:subscribe')).toBe(true);

  // A committed mode-change delta arrives → the room cache is invalidated.
  handlers.get('session:mode_changed')?.({ mode: 'CLASS' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-room'] });
});

it('is a no-op (no socket) when disabled or token is missing (REST poll fallback)', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: null }),
    { wrapper: wrapper(client) },
  );
  // No subscribe emitted because the hook short-circuits without a token.
  expect(emitted.length).toBe(0);
});

it('T054/SC-009: a share_started / share_stopped delta invalidates the share-state cache (refetch)', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );
  handlers.get('connect')?.();

  // A share start → the active-share tile appears (share-state query refetches).
  handlers.get('session:share_started')?.({ shareEventId: 's1' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-share'] });

  spy.mockClear();
  // A share stop → the tile clears (share-state query refetches).
  handlers.get('session:share_stopped')?.({ shareEventId: 's1' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-share'] });
});

it('T054/SC-009: a share_state (spotlight) and a staff-only share_request delta both reconcile the share-state cache', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );
  handlers.get('connect')?.();

  // A share_state delta carrying a new spotlight target → refetch flips room focus.
  handlers.get('session:share_state')?.({ spotlightParticipantId: 'p1' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-share'] });

  spy.mockClear();
  // A share_request delta (host/staff room only) → the host pending list refetches.
  handlers.get('session:share_request')?.({ shareEventId: 'r1' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-share'] });
});

it('T070/SC-013: chat:message / chat:announcement / chat:state / chat:deleted deltas reconcile the chat cache', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );
  handlers.get('connect')?.();

  for (const event of ['chat:message', 'chat:announcement', 'chat:state', 'chat:deleted'] as const) {
    spy.mockClear();
    handlers.get(event)?.({ id: 'x' });
    expect(spy, `${event} should invalidate the chat cache`).toHaveBeenCalledWith({
      queryKey: ['session-chat'],
    });
  }
});

it('T070/SC-005: a chat:private delta (to the viewer\'s identity) surfaces in their panel via cache invalidation', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );
  handlers.get('connect')?.();

  // The server only delivers chat:private to the parties' identity rooms; when it
  // arrives the viewer's chat history refetches (the private message appears).
  handlers.get('chat:private')?.({ id: 'priv-1', scope: 'PRIVATE' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-chat'] });
});

it('T072/SC-013: each breakout delta reconciles the breakout-state + my-placement caches', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );
  handlers.get('connect')?.();

  // A state/layout delta → the panel + banner refetch the authoritative breakout
  // state and my-placement (the socket is a hint; REST reconciles — FR-024).
  for (const event of [
    'session:breakout_state',
    'session:breakout_moved',
    'session:breakout_closing_warning',
    'session:breakout_returned',
  ] as const) {
    spy.mockClear();
    handlers.get(event)?.({ meetingId: 'm1' });
    expect(spy, `${event} should invalidate the breakout-state cache`).toHaveBeenCalledWith({
      queryKey: ['session-breakouts'],
    });
    expect(spy, `${event} should invalidate the my-placement cache`).toHaveBeenCalledWith({
      queryKey: ['session-breakouts-me'],
    });
  }
});
